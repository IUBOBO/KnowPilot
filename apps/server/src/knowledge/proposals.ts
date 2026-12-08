import {randomUUID,createHash} from 'node:crypto';
import {Value} from 'typebox/value';
import {AppError,KnowledgeProposalInputSchema,type KnowledgeProposal,type KnowledgeProposalInput} from '@knowpilot/shared';
import {PgDatabase} from '../db/pg-database.ts';
import {withWriteTransaction} from '../db/index.ts';
import {stageSourceVersion,validateDependencies,type SourcePartInput} from '../indexing/sources.ts';
import {embeddingModelKey,type AppConfig} from '../config.ts';
import {readSourceRef} from '../retrieval/unified.ts';

type Row={id:string;owner_id:string;payload:KnowledgeProposalInput;revision:number;state:KnowledgeProposal['state'];updated_at:string;published_source_id:string|null};
function view(r:Row):KnowledgeProposal{return {...r.payload,id:r.id,ownerId:r.owner_id,revision:r.revision,state:r.state,updatedAt:r.updated_at,publishedSourceId:r.published_source_id};}
async function audit(db:PgDatabase,id:string,action:string,revision:number){const who=db.postgres.identity()!;await db.postgres.query('INSERT INTO knowledge_proposal_events(id,proposal_id,workspace_id,actor_id,action,revision) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),id,who.workspaceId,who.userId,action,revision]);}
export async function getProposal(db:PgDatabase,id:string):Promise<KnowledgeProposal>{
  const row=(await db.postgres.query<Row&Record<string,unknown>>('SELECT * FROM knowledge_proposals WHERE id=$1',[id]))[0];
  if(!row)throw new AppError('not_found','提案不存在或不可访问。');return view(row);
}
export async function listProposals(db:PgDatabase):Promise<KnowledgeProposal[]>{return (await db.postgres.query<Row&Record<string,unknown>>('SELECT * FROM knowledge_proposals ORDER BY updated_at DESC,id LIMIT 200')).map(view);}
export async function saveProposal(db:PgDatabase,raw:unknown,id?:string,expected?:number):Promise<KnowledgeProposal>{
  if(!Value.Check(KnowledgeProposalInputSchema,raw)||raw.kind==='faq'&&!raw.faq)throw new AppError('invalid_argument','请填写完整的知识正文或 FAQ 字段。');
  let input:KnowledgeProposalInput=raw;
  return withWriteTransaction(db,async()=>{
    await validateDependencies(db,input.dependencies,input.targetSourceId);
    if(input.evidence){
      const evidence=[];
      for(const item of input.evidence){
        const dependency=input.dependencies.find(d=>d.sourceId===item.source.sourceId&&String(d.revision)===item.source.revision&&d.contentHash===item.source.contentHash);
        const read=await readSourceRef(db,item.source);
        if(!dependency||!item.excerpt.trim()||!read.body.includes(item.excerpt))throw new AppError('invalid_argument','提案摘录未匹配所选来源。');
        evidence.push({source:read.source,title:read.title,excerpt:item.excerpt});
      }
      input={...input,evidence};
    }
    if(input.targetSourceId){
      const source=(await db.postgres.query<{current_revision:number;editable:boolean;kind:string}>('SELECT current_revision,kind,knowpilot.can_edit_source(id) AS editable FROM platform_sources WHERE id=$1',[input.targetSourceId]))[0];
      if(!source?.editable||source.kind!==input.kind)throw new AppError('permission_denied','不能编辑此知识。');
      if(source.current_revision!==input.expectedSourceRevision)throw new AppError('invalid_argument','正式版本已变化，请重新读取。',{httpStatus:409});
    }
    const who=db.postgres.identity()!;
    if(id){
      const rows=await db.postgres.query(`UPDATE knowledge_proposals SET payload=$2::jsonb,revision=revision+1,state='draft',updated_at=now()
       WHERE id=$1 AND owner_id=$3 AND revision=$4 AND state IN ('draft','rejected') RETURNING id`,[id,JSON.stringify(input),who.userId,expected]);
      if(!rows.length)throw new AppError('invalid_argument','提案已变化或不能编辑，请重新读取。',{httpStatus:409});
    }else{id=randomUUID();await db.postgres.query('INSERT INTO knowledge_proposals(id,workspace_id,owner_id,kind,payload) VALUES($1,$2,$3,$4,$5::jsonb)',[id,who.workspaceId,who.userId,input.kind,JSON.stringify(input)]);}
    const saved=await getProposal(db,id);await audit(db,id,'save',saved.revision);return saved;
  });
}
export function wikiParts(body:string):SourcePartInput[]{
  const sections=body.split(/(?=^#{1,6}\s)/mu).filter(s=>s.trim());
  return sections.flatMap((section,n)=>{
    const title=/^#{1,6}\s+(.+)$/mu.exec(section)?.[1]??'正文',sectionId='section-'+n+'-'+createHash('sha256').update(title).digest('hex').slice(0,12);
    const parts:SourcePartInput[]=[];for(let i=0;i<section.length;i+=6000)parts.push({body:section.slice(i,i+6000),locator:{sectionId,sectionPath:[title]},recordKind:'wiki_section'});return parts;
  });
}
export async function transitionProposal(db:PgDatabase,cfg:AppConfig,id:string,expected:number,action:'submit'|'reject'|'publish-private'|'publish-workspace'){
  return withWriteTransaction(db,async()=>{
    await db.postgres.query('SELECT id FROM knowledge_proposals WHERE id=$1 FOR UPDATE',[id]);
    const p=await getProposal(db,id),who=db.postgres.identity()!,curator=['admin','mentor'].includes(who.role);
    if(p.revision!==expected)throw new AppError('invalid_argument','提案版本已变化，请重新读取。',{httpStatus:409});
    if(action==='submit'){
      if(p.ownerId!==who.userId||!['draft','rejected'].includes(p.state))throw new AppError('permission_denied','只有作者可提交待审提案。');
      await validateDependencies(db,p.dependencies,p.targetSourceId);
      await db.postgres.query("UPDATE knowledge_proposals SET state='submitted',revision=revision+1,updated_at=now() WHERE id=$1",[id]);
    }else if(action==='reject'){
      if(!curator||p.state!=='submitted')throw new AppError('permission_denied','只有审核者可驳回待审提案。');
      await db.postgres.query("UPDATE knowledge_proposals SET state='rejected',revision=revision+1,updated_at=now() WHERE id=$1",[id]);
    }else{
      const group=action==='publish-workspace';
      if(p.state==='published'||group&&(!curator||p.state!=='submitted')||!group&&p.ownerId!==who.userId)throw new AppError('permission_denied','请先提交审核；共享发布需要组内审核者确认。');
      const faq=p.faq,answerPartId='answer-'+id;
      const parts:SourcePartInput[]=p.kind==='wiki'?wikiParts(p.body):[
        {body:faq!.question,locator:{answerPartId},recordKind:'faq_question'},...faq!.aliases.map(a=>({body:a,locator:{answerPartId},recordKind:'faq_alias'})),
        {body:faq!.answer,locator:{answerPartId},recordKind:'faq_answer'}];
      const receipt=await stageSourceVersion(db,{...(p.targetSourceId?{sourceId:p.targetSourceId,expectedRevision:p.expectedSourceRevision!}:{}),kind:p.kind,title:p.title,body:p.kind==='faq'?faq!.answer:p.body,
        visibility:group?'workspace':'private',parts,dependencies:p.dependencies,metadata:{...(faq??{}),proposalId:p.id,reviewedBy:who.userId,semanticReview:'human_confirmed'},modelKey:embeddingModelKey(cfg),replaceFailedGeneration:true});
      await db.postgres.query("UPDATE knowledge_proposals SET state='published',published_source_id=$2,revision=revision+1,updated_at=now() WHERE id=$1",[id,receipt.sourceId]);
      await audit(db,id,action,p.revision+1);
      return {proposal:await getProposal(db,id),index:receipt};
    }
    await audit(db,id,action,p.revision+1);return {proposal:await getProposal(db,id)};
  });
}
