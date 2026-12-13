import {AppError,hasPermission,SUBMISSION_STATUS_LABELS,type AuthUser,type KnowledgeAnswer,type Submission} from '@knowpilot/shared';
import type {PgDatabase} from '../db/pg-database.ts';
import {withWriteTransaction} from '../db/index.ts';
import {canReadSubmissions,submissionScope} from '../auth/scope.ts';
import {getSubmissionFor} from '../submissions/repo.ts';
import {submissionEvidence,renderRecordBody} from '../retrieval/records.ts';
import {describePeriod,readRulePeriods,asOfDate} from './rule-period.ts';
import {ledgerReference} from '../retrieval/ledger-answers.ts';
import {historyDependenciesReadable} from '../retrieval/history-dependencies.ts';
import {canonicalRef} from '../retrieval/unified.ts';

export const materialRoles = ['review','submitted','rule','template'] as const;
export type MaterialRole = (typeof materialRoles)[number];
type Citation = KnowledgeAnswer['citations'][number];
type Item = {state:'ready'|'missing'|'confirm';text:string;citation:Citation};
type MaterialPart = {source_id:string;workspace_id:string;kind:'document';revision:number;content_hash:string;locator:Record<string,unknown>;title:string;body:string;role:MaterialRole;ordinal:number};

async function submissionFor(db:PgDatabase,id:string,user:AuthUser) {
  const identity=db.postgres.identity()!;
  if(identity.userId!==user.id||!canReadSubmissions(identity.role))throw new AppError('permission_denied','没有读取投稿台账的权限。');
  const actor={...user,role:identity.role};
  const row=await getSubmissionFor(db,id,submissionScope(actor));
  if(!row)throw new AppError('not_found','稿件不存在或不可访问。');
  return {row,canEdit:hasPermission(actor.role,'submission.write.all')||(hasPermission(actor.role,'submission.write.own')&&row.submittedById===actor.id)};
}
function selectedRound(submission:Submission,n?:number) {
  const round=submission.rounds.find(r=>r.roundNo===(n??submission.currentRoundNo));
  if(!round)throw new AppError('not_found','该投稿轮次尚未登记。');
  return round;
}

export async function changeRoundMaterial(db:PgDatabase,user:AuthUser,id:string,n:number,sourceId:string,revision:number,role:MaterialRole,remove:boolean) {
  if(!materialRoles.includes(role)||!Number.isSafeInteger(n)||n<1||!Number.isSafeInteger(revision)||revision<1)throw new AppError('invalid_argument','轮次、版本或材料用途无效。');
  return withWriteTransaction(db,async()=>{
    const {row,canEdit}=await submissionFor(db,id,user);
    if(!canEdit)throw new AppError('permission_denied','当前账号没有编辑这条投稿记录的权限。');
    const round=selectedRound(row,n);
    if(remove){
      const removed=await db.postgres.query('DELETE FROM submission_round_materials WHERE round_id=$1 AND source_id=$2 AND source_revision=$3 AND role=$4 RETURNING source_id',[round.id,sourceId,revision,role]);
      if(!removed.length)throw new AppError('not_found','此登记已变化或不可访问。');
      return;
    }
    const source=await db.postgres.query(`SELECT id FROM platform_sources WHERE id=$1 AND current_revision=$2 AND workspace_id=knowpilot.current_workspace_id()
      AND kind='document' AND state='published' AND knowpilot.source_is_grounded(id,current_revision) FOR SHARE`,[sourceId,revision]);
    if(!source.length)throw new AppError('not_found','请选择当前课题组可读取的正式文档版本。');
    await db.postgres.query(`INSERT INTO submission_round_materials(workspace_id,round_id,source_id,source_revision,role,registered_by)
      VALUES(knowpilot.current_workspace_id(),$1,$2,$3,$4,knowpilot.current_user_id())
      ON CONFLICT(workspace_id,round_id,source_id,role) DO NOTHING`,[round.id,sourceId,revision,role]);
    const entry=await db.postgres.query<{source_revision:number}>('SELECT source_revision FROM submission_round_materials WHERE round_id=$1 AND source_id=$2 AND role=$3',[round.id,sourceId,role]);
    if(entry[0]?.source_revision!==revision)throw new AppError('invalid_argument','已有其他版本登记，请先核对并解除原登记。',{httpStatus:409});
  });
}

export async function revisionChecklist(db:PgDatabase,user:AuthUser,id:string,n?:number,day=asOfDate('')){
  const {row,canEdit}=await submissionFor(db,id,user);
  const round=selectedRound(row,n),workspaceId=db.postgres.identity()!.workspaceId;
  const record=submissionEvidence(row,new Date().toISOString());
  const roundField=record.fields.find(f=>f.label==='第 '+round.roundNo+' 轮')!;
  const evidence:Citation={source:ledgerReference(workspaceId,'M-SUBMIT',record),title:row.title,excerpt:renderRecordBody([roundField]),verification:'excerpt_matched'};
  const items:Item[]=[{state:'ready',text:'第 '+round.roundNo+' 轮台账状态为'+SUBMISSION_STATUS_LABELS[round.status]+'。',citation:evidence}];
  const parts=await db.postgres.query<MaterialPart>(`SELECT s.id AS source_id,s.workspace_id,s.kind,m.role,v.revision,v.content_hash,coalesce(v.metadata->>'title',s.title) AS title,p.body,p.locator,p.ordinal
    FROM submission_round_materials m JOIN platform_sources s ON s.id=m.source_id
    JOIN source_versions v ON v.source_id=s.id AND v.revision=m.source_revision
    CROSS JOIN LATERAL (SELECT body,locator,ordinal FROM source_parts WHERE source_id=s.id AND revision=v.revision AND record_kind IN ('document_chunk','document_child') ORDER BY ordinal) p
    WHERE m.round_id=$1 AND s.state='published' AND knowpilot.source_is_grounded(s.id,s.current_revision) ORDER BY m.role,s.id,p.ordinal`,[round.id]);
  const materials=new Map<string,{documentId:string;revision:string;role:MaterialRole;title:string}>();
  const ruleStatus=new Map((await readRulePeriods(db,[...new Set(parts.filter(p=>p.role==='rule').map(p=>p.source_id))],day)).map(r=>[r.sourceId,describePeriod(r,day)]));
  const archivedAccess=new Map<string,boolean>();
  for(const part of parts){
    const version=part.source_id+':'+part.revision;
    if(!archivedAccess.has(version))archivedAccess.set(version,await historyDependenciesReadable(db,part.source_id,String(part.revision)));
    if(!archivedAccess.get(version))continue;
    const key=part.source_id+':'+part.role,first=!materials.has(key);
    materials.set(key,{documentId:part.source_id,revision:String(part.revision),role:part.role,title:part.title});
    const cite=(excerpt:string):Citation=>({source:canonicalRef(part),title:part.title,excerpt,verification:'excerpt_matched'});
    if(part.role==='rule'&&first&&ruleStatus.has(part.source_id))items.push({state:'confirm',text:ruleStatus.get(part.source_id)!,citation:cite(part.body.slice(0,200))});
    if(part.role==='submitted'&&first)items.push({state:'ready',text:'本轮已登记提交《'+part.title+'》。',citation:cite(part.body.slice(0,200))});
    if(part.role==='template'&&first)items.push({state:'ready',text:'本轮登记的模板为《'+part.title+'》。',citation:cite(part.body.slice(0,200))});
    if(part.role!=='review'&&part.role!=='rule')continue;
    for(const phrase of part.body.match(/[^。！？\n]+[。！？]?/gu)??[]){
      const line=phrase.trim();
      if(!line||!/(补交|补充|提交|附上|修改|回应|请|要求|必须|截止|务必|应当|缺少|尚未|仍缺|未附|遗漏|缺失)/u.test(line))continue;
      // A request in a review is evidence of a requirement, not evidence of non-delivery.
      const missing=part.role==='review'&&/(?:尚未提交|尚未提供|仍缺|未附上|未附带|缺少|遗漏了)/u.test(line)&&!/(?:若|如果|并非|不再|无需|已经|已提交|已补)/u.test(line);
      const excerpt=line.slice(0,600);
      if(!items.some(item=>item.citation.source.sourceId===part.source_id&&item.citation.excerpt===excerpt))items.push({
        state:missing?'missing':'confirm',text:(missing?'审稿意见记录的缺项，需核对后续是否已补：':part.role==='rule'?'核对本轮制度要求：':'核对本轮审稿要求：')+excerpt,citation:cite(excerpt),
      });
    }
  }
  for(const [role,label] of [['review','审稿意见'],['submitted','已交附件'],['rule','适用制度'],['template','返修模板']] as const)
    if(![...materials.values()].some(m=>m.role===role))items.push({state:'confirm',text:'第 '+round.roundNo+' 轮尚无可核对的'+label+'登记。',citation:evidence});
  return {submissionId:id,title:row.title,currentRoundNo:row.currentRoundNo,roundNo:round.roundNo,
    previousRoundNo:row.rounds.filter(r=>r.roundNo<round.roundNo).at(-1)?.roundNo??null,rounds:row.rounds.map(r=>({roundNo:r.roundNo,status:r.status})),canEdit,materials:[...materials.values()],items};
}
