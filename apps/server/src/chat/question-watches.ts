import {randomUUID} from 'node:crypto';
import {AppError,hasPermission,type AskResponse,type AuthUser,type KnowledgeAnswer,type QuestionWatchItem} from '@knowpilot/shared';
import {withWriteTransaction} from '../db/index.ts';
import {asPersistedJobOwner} from '../db/application.ts';
import type {PgDatabase} from '../db/pg-database.ts';
import {currentRuleAt,asOfDate} from '../knowledge/rule-period.ts';
import {archiveGap,archiveEvidence,type ArchiveGap,type ArchiveEvidence} from './archive-attachments.ts';

type Part={id:string;source_id:string;revision:number;title:string;body:string;locator:{page?:number;chunkId?:string}};
type Watch={id:string;turn_id:string;target_year:number;audience:string;status:'waiting'|'answered';source_id:string|null;
  source_revision:number|null;part_id:string|null;read_at:string|null;answered_at:string|null;created_at:string;question:string;history_kind:'quick'|'analysis'|'research'};
const sourceTables = `FROM platform_sources s JOIN source_parts p ON p.source_id=s.id AND p.revision=s.current_revision
  JOIN documents d ON d.id=s.id AND d.material IN ('sop','rule')`;
const readable = `s.kind='document' AND s.state='published' AND s.active_generation IS NOT NULL
  AND p.record_kind<>'document_compat' AND knowpilot.source_is_grounded(s.id,s.current_revision)`;
const fields = 'p.id,s.id AS source_id,s.current_revision AS revision,s.title,p.body,p.locator';

// A rule with a narrower application period or audience cannot satisfy a general laboratory question.
const applicableAudience = `NOT EXISTS (SELECT 1 FROM document_rule_periods r WHERE r.source_id=s.id
  AND btrim(r.applies_to) NOT IN ('','全体','全组','全实验室','全体学生','全体成员',$4))`;

async function findEvidence(db:PgDatabase,gap:ArchiveGap) {
  // Read authorized evidence in pages, including equally applicable rules that might conflict.
  const found=new Map<string,{part:Part;proof:ArchiveEvidence}>();
  let cursor='';
  for (;;) {
    const rows=await db.postgres.query<Part>(`SELECT ${fields} ${sourceTables}
      WHERE ${readable} AND ${currentRuleAt('$1',false)} AND ${applicableAudience} AND p.id>$2
      AND (s.title LIKE $3 OR p.body LIKE $3) AND (p.body LIKE '%附件%' OR p.body LIKE '%材料%')
      ORDER BY p.id LIMIT 64`,[asOfDate(''),cursor,'%'+gap.year+'%',gap.audience]);
    for (const part of rows) {
      const proof=archiveEvidence(gap,part.title,part.body);
      if(proof&&!found.has(proof.key))found.set(proof.key,{part,proof});
      if(found.size>1)return undefined;
    }
    if(rows.length<64) return found.values().next().value;
    cursor=rows[rows.length-1]!.id;
  }
}

/** Invoked in the same transaction that marks a successful original turn completed. */
export async function trackUnanswered(db:PgDatabase,viewer:AuthUser|undefined,turnId:string,query:string,
  answer:KnowledgeAnswer,sourceIds?:readonly string[]) {
  const actor=db.postgres.identity();
  if(!actor||viewer?.id!==actor.userId||sourceIds||answer.catalog||!hasPermission(actor.role,'chat.use'))return;
  if(answer.diagnostics.some(code=>['index_unavailable','index_stale','source_changed'].includes(code)))return;
  const gap=archiveGap(query);
  if(gap)await trackArchiveGap(db,turnId,gap,answer.citations);
}

export async function trackResearchGap(db:PgDatabase,turnId:string,response:AskResponse){
  if(response.documentScope||response.delivery.status==='interrupted'||response.delivery.stopReason==='model_error')return;
  const gap=archiveGap(response.question);
  if(!gap)return;
  const citations=response.answer.citations.flatMap(c=>c.sourceType==='record'?[]:[{
    title:c.sourceType==='document'?c.documentTitle:c.title,excerpt:c.excerpt,
  }]);
  await trackArchiveGap(db,turnId,gap,citations);
}

async function trackArchiveGap(db:PgDatabase,turnId:string,gap:ArchiveGap,citations:readonly {title:string;excerpt:string}[]){
  const actor=db.postgres.identity();
  if(!actor||!hasPermission(actor.role,'chat.use')||citations.some(c=>archiveEvidence(gap,c.title,c.excerpt)))return;
  await db.postgres.query(`INSERT INTO question_watches(id,turn_id,workspace_id,owner_id,target_year,audience)
    SELECT $1,id,workspace_id,owner_id,$3,$4 FROM chat_turns WHERE id=$2
    ON CONFLICT(turn_id) DO NOTHING`,[randomUUID(),turnId,gap.year,gap.audience]);
}

async function liveResult(db:PgDatabase,w:Watch) {
  if(w.status!=='answered'||!w.part_id)return;
  const part=(await db.postgres.query<Part>(`SELECT ${fields} ${sourceTables}
    WHERE ${readable} AND ${currentRuleAt('$1',false)} AND s.id=$2 AND s.current_revision=$3 AND p.id=$5 AND ${applicableAudience}`,
    [asOfDate(''),w.source_id,w.source_revision,w.audience,w.part_id]))[0];
  if(!part)return;
  const proof=archiveEvidence({year:w.target_year,audience:w.audience},part.title,part.body);
  if(proof)return {part,proof};
}

export async function listQuestionWatches(db:PgDatabase,options:{turnId?:string;runId?:string;unread?:boolean}={}):Promise<QuestionWatchItem[]> {
  const {turnId,runId,unread=false}=options;
  const rows=await db.postgres.query<Watch>(`SELECT w.*,t.question,CASE t.answer->>'format'
     WHEN 'analysis-v1' THEN 'analysis' WHEN 'topic-session-v1' THEN 'research' ELSE 'quick' END AS history_kind
   FROM question_watches w JOIN chat_turns t ON t.id=w.turn_id
   WHERE w.status<>'cancelled' AND ($1::text IS NULL OR w.turn_id=$1)
   AND (NOT $2::boolean OR w.status='answered' AND w.read_at IS NULL)
   AND ($3::text IS NULL OR t.answer->>'runId'=$3 OR (t.id=$3 AND t.answer->>'format'='topic-session-v1'))
   ORDER BY coalesce(w.answered_at,w.created_at) DESC,w.id`,[turnId??null,unread,runId??null]);
  const items:QuestionWatchItem[]=[];
  for(const row of rows){
    const result=await liveResult(db,row);
    if(unread&&!result)continue;
    const item:QuestionWatchItem={id:row.id,turnId:row.turn_id,historyKind:row.history_kind,question:row.question,createdAt:row.created_at,
      status:result?'answered':'waiting',read:Boolean(result&&row.read_at)};
    if(result)Object.assign(item,{answer:result.proof.answer,excerpt:result.proof.excerpt,sourceId:result.part.source_id,
      sourceTitle:result.part.title,revision:result.part.revision,locator:{chunkId:result.part.id,...(result.part.locator.page&&{page:result.part.locator.page})},
      answeredAt:row.answered_at!});
    items.push(item);
  }
  return items;
}

export async function changeQuestionWatch(db:PgDatabase,id:string,action:unknown) {
  if(action!=='read'&&action!=='cancel')throw new AppError('invalid_argument','跟进操作无效。');
  const assignments=action==='cancel'?"status='cancelled',source_id=NULL,source_revision=NULL,part_id=NULL,answered_at=NULL,read_at=NULL"
    :"read_at=CASE WHEN status='answered' THEN coalesce(read_at,now()) ELSE read_at END";
  const changed=await db.postgres.query('UPDATE question_watches SET '+assignments+' WHERE id=$1 RETURNING id',[id]);
  if(!changed.length)throw new AppError('not_found','跟进记录不可用。');
}

async function checkNext(db:PgDatabase) {
  // All reads and the single inbox transition are in one transaction. A lost connection releases the row lock.
  return withWriteTransaction(db,async()=>{
    const w=(await db.postgres.query<Watch>(`SELECT * FROM question_watches WHERE status<>'cancelled'
      AND check_after<=now() ORDER BY check_after,id FOR UPDATE SKIP LOCKED LIMIT 1`))[0];
    if(!w)return false;
    let result=await findEvidence(db,{year:w.target_year,audience:w.audience});
    // Duplicate uploads can have new part IDs. Keep a still-valid prior citation and an acknowledged reminder.
    if(result && w.status==='answered' && w.part_id!==result.part.id){
      const existing=await liveResult(db,w);
      if(existing?.proof.key===result.proof.key)result=existing;
    }
    const alreadyAnswered=Boolean(result && w.status==='answered');
    await db.postgres.query(`UPDATE question_watches SET status=$2,source_id=$3,source_revision=$4,part_id=$5,
      answered_at=CASE WHEN $2='waiting' THEN NULL WHEN $6 THEN answered_at ELSE now() END,
      read_at=CASE WHEN $6 THEN read_at ELSE NULL END,check_after=now()+interval '1 hour' WHERE id=$1`,
      [w.id,result?'answered':'waiting',result?.part.source_id??null,result?.part.revision??null,result?.part.id??null,alreadyAnswered]);
    return true;
  });
}

export async function runQuestionWatchChecks(db:PgDatabase) {
  await db.postgres.query('SELECT knowpilot.dispatch_question_watch_events()');
  const owners=await db.postgres.query<{owner_id:string;workspace_id:string}>('SELECT * FROM knowpilot.due_question_watch_owners()');
  for(const owner of owners){
    try{
      await asPersistedJobOwner(db,owner.owner_id,owner.workspace_id,async()=>{
        if(hasPermission(db.postgres.identity()!.role,'chat.use')) {
          for(let i=0;i<8;i++)if(!await checkNext(db))break;
        }
      });
    }catch(e){
      // A suspended owner or transient read error must not block other members' due checks.
      if(!(e instanceof AppError&&['not_found','permission_denied'].includes(e.code)))console.warn('部分待答问题复查将在下一轮重试。');
    }
  }
}

export function startQuestionWatchWorker(db:PgDatabase) {
  let stopped=false,active:Promise<void>|undefined,timer:ReturnType<typeof setTimeout>;
  const tick=async()=>{
    try{await runQuestionWatchChecks(db);}catch{console.warn('待答问题复查将在下一轮重试。');}
    if(!stopped)timer=setTimeout(()=>{active=tick();},5000).unref();
  };
  active=tick();
  return async()=>{stopped=true;clearTimeout(timer);await active;};
}
