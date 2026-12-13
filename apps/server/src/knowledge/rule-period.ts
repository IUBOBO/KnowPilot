import {AppError} from '@knowpilot/shared';
import type {PgDatabase} from '../db/pg-database.ts';
import {withWriteTransaction} from '../db/index.ts';

type Period={startsOn:string|null;endsOn:string|null;appliesTo:string;replacesSourceId:string|null;revision:number};
type Rule=Period&{sourceId:string;title:string;canEdit:boolean;superseded:boolean};
const datePattern=/^\d{4}-\d{2}-\d{2}$/u;
function date(value:unknown):string|null {
  if(value===null)return null;
  if(typeof value!=='string'||!datePattern.test(value)||value.startsWith('0000'))throw new AppError('invalid_argument','请输入有效日历日期。');
  const time=Date.parse(value+'T00:00:00Z');
  if(!Number.isFinite(time)||new Date(time).toISOString().slice(0,10)!==value)throw new AppError('invalid_argument','请输入有效日历日期。');
  return value;
}
export function asOfDate(text:string,now=new Date()):string {
  const match=/(\d{4})[-年](\d{1,2})[-月](\d{1,2})(?:日)?(?!\d)/u.exec(text);
  if(match)return date(match[1]+'-'+match[2]!.padStart(2,'0')+'-'+match[3]!.padStart(2,'0'))!;
  return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
}

/** The successor is evaluated through the same source RLS and, for group messages, the same public visibility. */
export function supersededAt(source:string,day:string,publicOnly:boolean){
  return `EXISTS(SELECT 1 FROM document_rule_periods successor JOIN platform_sources newer ON newer.id=successor.source_id
    WHERE successor.replaces_source_id=${source} AND successor.starts_on<=${day}::date AND newer.state='published'
    AND knowpilot.source_is_grounded(newer.id,newer.current_revision) ${publicOnly?'AND knowpilot.source_group_readable(newer.id)':''})`;
}
export function currentRuleAt(day:string,publicOnly:boolean){
  return `NOT EXISTS(SELECT 1 FROM document_rule_periods period WHERE period.source_id=s.id
    AND (period.starts_on>${day}::date OR period.ends_on<${day}::date)) AND NOT ${supersededAt('s.id',day,publicOnly)}`;
}
export async function readRulePeriods(db:PgDatabase,ids:readonly string[],day:string,publicOnly=false):Promise<Rule[]> {
  if(!ids.length)return [];
  return db.postgres.query<Rule>(`SELECT s.id AS "sourceId",s.title,(s.workspace_id=knowpilot.current_workspace_id() AND knowpilot.can_edit_source(s.id)) AS "canEdit",
    p.starts_on::text AS "startsOn",p.ends_on::text AS "endsOn",coalesce(p.applies_to,'') AS "appliesTo",target.id AS "replacesSourceId",coalesce(p.revision,0) AS revision,
    ${supersededAt('s.id','$2',publicOnly)} AS superseded
    FROM platform_sources s JOIN documents d ON d.id=s.id AND d.material='rule' LEFT JOIN document_rule_periods p ON p.source_id=s.id
    LEFT JOIN platform_sources target ON target.id=p.replaces_source_id
    WHERE s.id=ANY($1::text[]) AND s.kind='document' ORDER BY s.id`,[ids,day]);
}
function status(rule:Rule,day:string){
  if(rule.superseded)return '已有生效的替代制度';
  if(rule.startsOn&&rule.startsOn>day)return '尚未生效';
  if(rule.endsOn&&rule.endsOn<day)return '已超过有效期';
  return rule.startsOn||rule.endsOn?'在登记有效期内':'有效期未登记';
}
export function describePeriod(rule:Rule,day:string){
  return '《'+rule.title+'》在 '+day+' '+status(rule,day)+'。'+
    (rule.startsOn?'生效日期 '+rule.startsOn+'。':'')+(rule.endsOn?'截止日期 '+rule.endsOn+'。':'')+
    (rule.appliesTo?'适用范围：'+rule.appliesTo+'。':'适用范围未登记。');
}
export async function getRulePeriod(db:PgDatabase,id:string) {
  const day=asOfDate(''),rule=(await readRulePeriods(db,[id],day))[0];
  if(!rule)throw new AppError('not_found','此制度资料不存在或不可访问。');
  const {sourceId,canEdit,startsOn,endsOn,appliesTo,replacesSourceId,revision}=rule;
  return {sourceId,canEdit,status:status(rule,day),period:{startsOn,endsOn,appliesTo,replacesSourceId,revision}};
}
export async function saveRulePeriod(db:PgDatabase,id:string,input:Record<string,unknown>){
  const startsOn=date(input['startsOn']),endsOn=date(input['endsOn']),appliesTo=input['appliesTo'],replaces=input['replacesSourceId'],expected=input['expectedRevision'];
  if(typeof appliesTo!=='string'||appliesTo.length>500||!Number.isSafeInteger(expected)||Number(expected)<0||startsOn&&endsOn&&startsOn>endsOn||
      replaces!==null&&(typeof replaces!=='string'||!replaces||replaces.length>128||replaces===id||!startsOn))
    throw new AppError('invalid_argument','请核对适用范围、日期和被替代的制度。');
  return withWriteTransaction(db,async()=>{
    const workspaceId=db.postgres.identity()!.workspaceId;
    await db.postgres.query('SELECT pg_advisory_xact_lock(hashtext($1))',['rule-period:'+workspaceId]);
    const current=await getRulePeriod(db,id);
    if(!current.canEdit)throw new AppError('permission_denied','没有维护该制度的权限。');
    if(current.period.revision!==expected)throw new AppError('invalid_argument','制度信息已更新，请重新打开。',{httpStatus:409});
    if(replaces){
      const target=await db.postgres.query(`SELECT s.id FROM platform_sources s JOIN documents d ON d.id=s.id
        WHERE s.id=$1 AND s.workspace_id=$2 AND d.material='rule' AND s.state='published'`,[replaces,workspaceId]);
      if(!target.length)throw new AppError('not_found','被替代的制度不可访问。');
      const loop=await db.postgres.query(`WITH RECURSIVE chain(id) AS (SELECT $1::text UNION SELECT p.replaces_source_id FROM chain c
        JOIN document_rule_periods p ON p.source_id=c.id WHERE p.replaces_source_id IS NOT NULL) SELECT id FROM chain WHERE id=$2`,[replaces,id]);
      if(loop.length)throw new AppError('invalid_argument','制度替代关系不能成环。');
    }
    await db.postgres.query(`INSERT INTO document_rule_periods(source_id,starts_on,ends_on,applies_to,replaces_source_id,revision)
      VALUES ($1,$2,$3,$4,$5,1) ON CONFLICT(source_id) DO UPDATE SET starts_on=excluded.starts_on,ends_on=excluded.ends_on,
      applies_to=excluded.applies_to,replaces_source_id=excluded.replaces_source_id,revision=document_rule_periods.revision+1`,[id,startsOn,endsOn,appliesTo.trim(),replaces]);
    return getRulePeriod(db,id);
  });
}
