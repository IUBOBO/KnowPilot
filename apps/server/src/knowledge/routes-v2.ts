import {chatRoutes} from '../chat/routes.ts';
import {previewDocumentChunks,confirmDocumentChunks,cancelDocumentChunks} from '../documents/chunk-preview.ts';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { Value } from 'typebox/value';
import { AppError,KnowledgeAnswerSchema,ReadKnowledgeSourceSchema,ConfirmKnowledgeGenerationSchema,negotiatePlatformProtocol,type AuthUser,type KnowledgeSourceSummary,type ListKnowledgeSourcesResponse } from '@knowpilot/shared';
import type {MutableModels} from '@earendil-works/pi-ai';
import {getProposal,listProposals,saveProposal,transitionProposal} from './proposals.ts';
import {previewKnowledgeModel,confirmKnowledgeModel} from './model-workflow.ts';
import {stageSourceVersion} from '../indexing/sources.ts';
import {embeddingModelKey} from '../config.ts';
import {answerKnowledge} from './faq.ts';
import {previewFaqImport,commitFaqImport} from './faq-import.ts';
import {createDirectory,moveSourceDirectory} from './directories.ts';
import {readDocumentOriginal} from '../documents/original.ts';
import {documentPreviewPdf} from '../documents/office-preview.ts';
import {createHash,randomUUID} from 'node:crypto';
import {withWriteTransaction} from '../db/index.ts';
import type { AppConfig } from '../config.ts';
import type { Db } from '../db/index.ts';
import { PgDatabase } from '../db/pg-database.ts';
import { readSourceRef,retrieveUnified } from '../retrieval/unified.ts';

type Environment={Variables:{user:AuthUser|null}};
const idPattern=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}(?![\s\S])/;
const revisionNumber=(value:unknown):number=>{if(!Number.isInteger(value)||Number(value)<1||Number(value)>2147483647)throw new AppError('invalid_argument','版本无效。');return Number(value);};
function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))throw new AppError('invalid_argument','请求内容无效。');return value as Record<string,unknown>;}
export async function knowledgeJson(c:{req:{json:()=>Promise<unknown>}}):Promise<unknown>{
  try{return await c.req.json();}catch{throw new AppError('invalid_argument','请求内容不是有效 JSON。');}
}
export function knowledgeRoutes(db:Db,config:AppConfig,models:MutableModels):Hono<Environment>{
  const app=new Hono<Environment>();
  const pg=()=>{if(!(db instanceof PgDatabase))throw new AppError('upstream_unavailable','知识平台尚未接入 PostgreSQL。');return db;};
  app.use('*',bodyLimit({maxSize:8*1024*1024,onError:()=>{throw new AppError('invalid_argument','请求内容超过 8 MiB。');}}));
  app.use('*',async(c,next)=>{
    c.header('Cache-Control','private, no-store');
    c.header('Vary','Cookie, X-KnowPilot-Workspace, X-KnowPilot-Protocol');
    if(!c.get('user'))throw new AppError('unauthenticated','请先登录。');
    if(negotiatePlatformProtocol(c.req.header('x-knowpilot-protocol'))!==2)throw new AppError('invalid_argument','此接口需要明确使用知识来源协议 2。');
    pg();await next();
  });
  if(db instanceof PgDatabase)app.route('/chat',chatRoutes(db,config));
  app.get('/sources',async c=>{
    const kind=c.req.query('kind'),status=c.req.query('state');
    if(kind&&!['document','wiki','faq','record'].includes(kind)||status&&!['draft','published','withdrawn'].includes(status))throw new AppError('invalid_argument','来源筛选无效。');
    const rawLimit=Number(c.req.query('limit')??200),rawOffset=Number(c.req.query('offset')??0);
    if(!Number.isInteger(rawLimit)||rawLimit<1||rawLimit>500||!Number.isInteger(rawOffset)||rawOffset<0)throw new AppError('invalid_argument','分页参数无效。');
    const params=[kind??null,status??null];
    const filter=`($1::text IS NULL OR s.kind=$1) AND ($2::text IS NULL OR s.state=$2) AND s.state<>'deleted'`;
    const total=(await pg().postgres.query<{n:number}>(`SELECT count(*)::integer AS n FROM platform_sources s WHERE ${filter}`,params))[0]!.n;
    const sources=await pg().postgres.query<KnowledgeSourceSummary & Record<string,unknown>>(`SELECT s.id,s.workspace_id AS "workspaceId",s.kind,s.title,s.current_revision::text AS revision,s.state,s.visibility,
      s.pending_revision::text AS "pendingRevision",CASE WHEN pending.status='failed' THEN 'failed' WHEN s.pending_generation IS NOT NULL THEN 'pending'
      WHEN s.active_generation IS NULL THEN 'unindexed' WHEN jsonb_array_length(active.diagnostics)>0 THEN 'partial' ELSE 'ready' END AS "indexState",
      knowpilot.source_is_grounded(s.id,s.current_revision) AS grounded,knowpilot.can_edit_source(s.id) AS "canEdit",s.updated_at AS "updatedAt",s.directory_id AS "directoryId",s.organization_revision AS "organizationRevision",s.owner_id AS "ownerId"
      FROM platform_sources s LEFT JOIN index_outbox active ON active.generation=s.active_generation LEFT JOIN index_outbox pending ON pending.generation=s.pending_generation
      WHERE ${filter} ORDER BY s.updated_at DESC,s.id LIMIT $3 OFFSET $4`,[...params,rawLimit,rawOffset]);
    return c.json({version:2,sources,total} satisfies ListKnowledgeSourcesResponse);
  });
  app.get('/sources/:id',async c=>{
    const id=c.req.param('id'),revision=c.req.query('revision');
    if(!idPattern.test(id)||revision&&!/^[1-9]\d{0,9}(?![\s\S])/.test(revision))throw new AppError('invalid_argument','来源编号或版本无效。');
    if(revision)revisionNumber(Number(revision));
    const rows=await pg().postgres.query(`SELECT s.id,s.workspace_id AS "workspaceId",s.kind,s.state,s.current_revision AS "currentRevision",s.active_generation AS "activeGeneration",knowpilot.can_edit_source(s.id) AS "canEdit",v.revision,v.content_hash AS "contentHash",
      coalesce(v.metadata->>'title',s.title) AS title,v.body,v.metadata,v.created_at AS "createdAt"
      FROM platform_sources s JOIN source_versions v ON v.source_id=s.id AND v.revision=coalesce($2::integer,s.current_revision) WHERE s.id=$1`,[id,revision??null]);
    if(!rows[0])throw new AppError('not_found','来源不存在或不可访问。');
    return c.json({version:2,source:rows[0]});
  });
  app.get('/sources/:id/versions',async c=>{
    if(!idPattern.test(c.req.param('id')))throw new AppError('invalid_argument','来源编号无效。');
    const versions=await pg().postgres.query(`SELECT revision,content_hash AS "contentHash",created_at AS "createdAt",author_id AS "authorId" FROM source_versions WHERE source_id=$1 ORDER BY revision DESC LIMIT 100`,[c.req.param('id')]);
    return c.json({version:2,versions});
  });
  app.get('/sources/:id/:representation{original|preview}',async c=>{
    const revision=revisionNumber(Number(c.req.query('revision'))),id=c.req.param('id');
    const validate=async()=>{
      const source=(await pg().postgres.query<{hash:string}>(`SELECT d.content_hash AS hash FROM source_versions v JOIN documents d ON d.id=v.source_id JOIN platform_sources s ON s.id=d.id WHERE v.source_id=$1 AND v.revision=$2 AND s.kind='document' AND v.metadata->>'originalHash'=d.content_hash`,[id,revision]))[0];
      if(!source?.hash)throw new AppError('not_found','此历史版本的原件已变化或不可访问，请阅读留存文本。');
      return source.hash;
    };
    const expectedHash=await validate();const {doc,bytes}=await readDocumentOriginal(pg(),config,id,validate);
    if(createHash('sha256').update(bytes).digest('hex')!==expectedHash)throw new AppError('not_found','原件内容与所选版本不符，请阅读留存文本。');
    if(c.req.param('representation')==='preview'){
      const preview=await documentPreviewPdf(bytes,doc.fileName??'',config.repoRoot);
      if(await validate()!==expectedHash)throw new AppError('not_found','原件版本已变化，请重新打开。');
      return c.body(new Uint8Array(preview),200,{'Content-Type':'application/pdf','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
    }
    return c.body(bytes,200,{'Content-Type':'application/octet-stream','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(doc.fileName??'original'),'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
  });
  app.post('/sources/read',async c=>{
    const body=await knowledgeJson(c);if(!Value.Check(ReadKnowledgeSourceSchema,body))throw new AppError('invalid_argument','来源读取参数无效。');
    return c.json({version:2,...await readSourceRef(pg(),body.source,!body.history)});
  });
  app.post('/retrieval',async c=>c.json(await retrieveUnified(pg(),config,await knowledgeJson(c))));
  app.get('/directories',async c=>c.json({version:2,directories:await pg().postgres.query('SELECT id,parent_id AS "parentId",name,visibility,revision FROM knowledge_directories ORDER BY name,id')}));
  app.get('/knowledge-reviewers',async c=>c.json({version:2,reviewers:await pg().postgres.query('SELECT user_id AS "userId",display_name AS "displayName" FROM knowpilot.knowledge_reviewers()')}));
  app.get('/sources/:id/grants',async c=>{
    const permitted=(await pg().postgres.query<{ok:boolean}>('SELECT knowpilot.can_edit_source($1) AS ok',[c.req.param('id')]))[0]?.ok;
    if(!permitted)throw new AppError('not_found','资料不可维护。');
    return c.json({version:2,grants:await pg().postgres.query('SELECT id,grantee_workspace_id AS "workspaceId",grantee_user_id AS "userId",revision,revoked_at AS "revokedAt" FROM resource_grants WHERE source_id=$1 ORDER BY id',[c.req.param('id')])});
  });
  app.post('/sources/:id/review-request',async c=>{const b=object(await knowledgeJson(c));if(typeof b['reviewerId']!=='string'||!idPattern.test(b['reviewerId'])||b['confirmed']!==true)throw new AppError('invalid_argument','请选择审核者并确认单独开放资料。');const rows=await pg().postgres.query<{id:string}>('SELECT knowpilot.request_document_review($1,$2,$3) AS id',[c.req.param('id'),b['reviewerId'],revisionNumber(b['expectedRevision'])]);return c.json({version:2,grantId:rows[0]!.id});});
  app.post('/sources/:id/grants',async c=>{
    const b=object(await knowledgeJson(c)),who=pg().postgres.identity()!;
    if(!['admin','mentor'].includes(who.role)||typeof b['workspaceId']!=='string'||!idPattern.test(b['workspaceId'])||b['workspaceId']===who.workspaceId||b['confirmed']!==true)throw new AppError('invalid_argument','请选择其他课题组并确认共享正式版本。');
    const target=(await pg().postgres.query<{role:string|null}>('SELECT knowpilot.member_role($1) AS role',[b['workspaceId']]))[0]?.role;
    if(!target)throw new AppError('permission_denied','请选择本人已加入的目标课题组。');
    const expected=revisionNumber(b['expectedRevision']),id=randomUUID();
    await withWriteTransaction(pg(),async()=>{
      const current=await pg().postgres.query('SELECT id FROM platform_sources WHERE id=$1 AND workspace_id=$2 AND current_revision=$3 AND state=\'published\' AND knowpilot.can_edit_source(id) FOR UPDATE',[c.req.param('id'),who.workspaceId,expected]);if(!current.length)throw new AppError('invalid_argument','正式版本已变化或不能共享。',{httpStatus:409});
      await pg().postgres.query('INSERT INTO resource_grants(id,source_workspace_id,source_id,grantee_workspace_id) VALUES($1,$2,$3,$4)',[id,who.workspaceId,c.req.param('id'),b['workspaceId']]);
      await pg().postgres.query("INSERT INTO platform_audit(id,workspace_id,actor_id,action,object_id,detail) VALUES($1,$2,$3,'grant.create',$4,$5::jsonb)",[randomUUID(),who.workspaceId,who.userId,c.req.param('id'),JSON.stringify({grantId:id,targetWorkspaceId:b['workspaceId']})]);
    });return c.json({version:2,grantId:id},201);
  });
  app.post('/sources/:id/grants/:grantId/revoke',async c=>{const b=object(await knowledgeJson(c));const grant=await pg().postgres.query('SELECT id FROM resource_grants WHERE id=$1 AND source_id=$2',[c.req.param('grantId'),c.req.param('id')]);if(!grant.length)throw new AppError('not_found','授权不存在。');await pg().postgres.query('SELECT knowpilot.revoke_source_grant($1,$2)',[c.req.param('grantId'),revisionNumber(b['expectedRevision'])]);return c.json({version:2,revoked:true});});
  app.post('/directories',async c=>{const body=object(await knowledgeJson(c));if(typeof body['name']!=='string'||body['parentId']!==null&&typeof body['parentId']!=='string'||body['visibility']!=='private'&&body['visibility']!=='workspace')throw new AppError('invalid_argument','目录参数无效。');return c.json({version:2,id:await createDirectory(pg(),body['name'],body['parentId'] as string|null,body['visibility'])},201);});
  app.patch('/sources/:id/directory',async c=>{const body=object(await knowledgeJson(c));if(body['directoryId']!==null&&typeof body['directoryId']!=='string')throw new AppError('invalid_argument','目录编号无效。');return c.json({version:2,...await moveSourceDirectory(pg(),c.req.param('id'),body['directoryId'] as string|null,revisionNumber(body['expectedRevision']))});});
  app.post('/index-jobs/:id/retry',async c=>{
    const rows=await pg().postgres.query(`UPDATE index_outbox o SET status='queued',attempt=0,lease_until=NULL,lease_token=NULL,error_code=NULL,updated_at=now()
      FROM platform_sources s WHERE o.id=$1 AND s.id=o.source_id AND knowpilot.can_edit_source(s.id) AND o.status='failed' AND o.generation=s.pending_generation RETURNING o.id`,[c.req.param('id')]);
    if(!rows.length)throw new AppError('invalid_argument','此索引任务不能重试，请刷新状态。',{httpStatus:409});return c.json({version:2,retried:true});
  });
  app.post('/sources/:id/rebuild-index',async c=>{
    const body=object(await knowledgeJson(c)),revision=revisionNumber(body['expectedRevision']),generation=randomUUID(),jobId=randomUUID();
    await withWriteTransaction(pg(),async()=>{
      const source=(await pg().postgres.query<{workspace_id:string}>(`UPDATE platform_sources SET pending_generation=$3,pending_revision=current_revision WHERE id=$1 AND current_revision=$2 AND state='published' AND pending_generation IS NULL AND knowpilot.can_edit_source(id) RETURNING workspace_id`,[c.req.param('id'),revision,generation]))[0];
      if(!source)throw new AppError('invalid_argument','资料版本已变化或已有索引任务。',{httpStatus:409});
      await pg().postgres.query(`INSERT INTO index_outbox(id,workspace_id,source_id,revision,generation,action,model_key) VALUES($1,$2,$3,$4,$5,'upsert',$6)`,[jobId,source.workspace_id,c.req.param('id'),revision,generation,embeddingModelKey(config)]);
    });return c.json({version:2,jobId});
  });
  app.post('/answers/resolve',async c=>{
    const body=object(await knowledgeJson(c));if(typeof body['query']!=='string'||body['sourceIds']!==undefined&&(!Array.isArray(body['sourceIds'])||body['sourceIds'].length>100||body['sourceIds'].some(s=>typeof s!=='string'||!idPattern.test(s)))||body['conditions']!==undefined&&(!Array.isArray(body['conditions'])||body['conditions'].length>20||body['conditions'].some(s=>typeof s!=='string')))throw new AppError('invalid_argument','问答参数无效。');
    return c.json(await answerKnowledge(pg(),config,body['query'],body['sourceIds'] as string[]|undefined,body['conditions'] as string[]|undefined));
  });
  app.post('/faq-imports/preview',async c=>{const body=object(await knowledgeJson(c));if(typeof body['fileName']!=='string'||typeof body['base64']!=='string'||!/^[A-Za-z0-9+/]*={0,2}(?![\s\S])/.test(body['base64']))throw new AppError('invalid_argument','导入文件无效。');return c.json(await previewFaqImport(pg(),body['fileName'],Buffer.from(body['base64'],'base64')));});
  app.post('/faq-imports/:id/confirm',async c=>{const body=object(await knowledgeJson(c));if(body['confirmed']!==true)throw new AppError('invalid_argument','请确认仅创建私人草稿。');return c.json(await commitFaqImport(pg(),c.req.param('id')));});
  app.get('/proposals',async c=>c.json({version:2,proposals:await listProposals(pg())}));
  app.get('/proposals/:id',async c=>c.json({version:2,proposal:await getProposal(pg(),c.req.param('id'))}));
  app.get('/proposals/:id/events',async c=>c.json({version:2,events:await pg().postgres.query('SELECT action,revision,actor_id AS "actorId",at FROM knowledge_proposal_events WHERE proposal_id=$1 ORDER BY at,id',[c.req.param('id')])}));
  app.post('/proposals',async c=>c.json({version:2,proposal:await saveProposal(pg(),await knowledgeJson(c))},201));
  app.put('/proposals/:id',async c=>{const body=object(await knowledgeJson(c));return c.json({version:2,proposal:await saveProposal(pg(),body['proposal'],c.req.param('id'),revisionNumber(body['expectedRevision']))});});
  app.post('/proposals/:id/transition',async c=>{
    const body=object(await knowledgeJson(c)),action=body['action'];
    if(action!=='submit'&&action!=='reject'&&action!=='publish-private'&&action!=='publish-workspace')throw new AppError('invalid_argument','请选择提案操作。');
    return c.json({version:2,...await transitionProposal(pg(),config,c.req.param('id'),revisionNumber(body['expectedRevision']),action)});
  });
  app.post('/generation/preview',async c=>c.json(await previewKnowledgeModel({db:pg(),config,models},await knowledgeJson(c))));
  app.post('/generation/confirm',async c=>{const body=await knowledgeJson(c);if(!Value.Check(ConfirmKnowledgeGenerationSchema,body))throw new AppError('invalid_argument','请确认本次模型授权。');return c.json(await confirmKnowledgeModel(pg(),body.consentId,body.idempotencyKey),202);});
  app.post('/sources/:id/chunks/preview',async c=>c.json(await previewDocumentChunks(pg(),config,c.req.param('id'),await knowledgeJson(c))));
  app.post('/chunk-previews/:id/confirm',async c=>{const body=object(await knowledgeJson(c));if(body['confirmed']!==true)throw new AppError('invalid_argument','请确认按预览重建分块。');return c.json(await confirmDocumentChunks(pg(),config,c.req.param('id')),202);});
  app.post('/chunk-previews/:id/cancel',async c=>c.json(await cancelDocumentChunks(pg(),c.req.param('id'))));
  app.get('/knowledge-jobs',async c=>{
    const jobs=await pg().postgres.query<{result:unknown}>(`SELECT id,kind,status,progress,result,error_code AS "errorCode",cancel_requested AS "cancelRequested",created_at AS "createdAt",updated_at AS "updatedAt" FROM platform_jobs WHERE kind IN ('wiki','faq','answer') ORDER BY created_at DESC LIMIT 100`);
    for(const job of jobs){if(Value.Check(KnowledgeAnswerSchema,job.result)){try{for(const citation of job.result.citations)await readSourceRef(pg(),citation.source);}catch{job.result={version:2,mode:'evidence_only',text:'该回答的来源已变化或不可访问，请重新检索。',citations:[],diagnostics:['source_changed']};}}}
    return c.json({version:2,jobs});
  });
  app.post('/knowledge-jobs/:id/cancel',async c=>{
    await pg().postgres.query(`UPDATE model_consents SET revoked_at=now() WHERE id IN (SELECT consent_id FROM platform_jobs WHERE id=$1)`,[c.req.param('id')]);
    const rows=await pg().postgres.query(`UPDATE platform_jobs SET cancel_requested=true,status=CASE WHEN status='queued' THEN 'cancelled' ELSE status END,updated_at=now() WHERE id=$1 AND status IN ('queued','running') RETURNING id`,[c.req.param('id')]);
    return c.json({version:2,cancelled:rows.length>0});
  });
  app.get('/sources/:id/dependencies',async c=>{
    const raw=c.req.query('revision'),revision=raw===undefined?null:revisionNumber(Number(raw));
    const sources=await pg().postgres.query(`SELECT d.dependency_id AS "sourceId",d.dependency_revision AS revision,v.content_hash AS "contentHash",s.title,s.kind,s.current_revision AS "currentRevision",knowpilot.source_is_grounded(s.id,d.dependency_revision) AS grounded
      FROM source_dependencies d JOIN platform_sources s ON s.id=d.dependency_id JOIN source_versions v ON v.source_id=s.id AND v.revision=d.dependency_revision
      WHERE d.source_id=$1 AND d.revision=coalesce($2::integer,(SELECT current_revision FROM platform_sources WHERE id=$1))`,[c.req.param('id'),revision]);
    return c.json({version:2,sources});
  });
  app.post('/sources/:id/edit-proposal',async c=>{
    const body=object(await knowledgeJson(c)),revision=revisionNumber(body['revision']);
    const source=(await pg().postgres.query<{id:string;kind:string;title:string;current_revision:number;editable:boolean;body:string;metadata:Record<string,unknown>}>(`SELECT s.id,s.kind,s.title,s.current_revision,knowpilot.can_edit_source(s.id) AS editable,v.body,v.metadata FROM platform_sources s JOIN source_versions v ON v.source_id=s.id AND v.revision=$2 WHERE s.id=$1`,[c.req.param('id'),revision]))[0];
    if(!source?.editable||!['wiki','faq'].includes(source.kind))throw new AppError('not_found','此知识不能编辑。');
    const dependencies=await pg().postgres.query(`SELECT d.dependency_id AS "sourceId",d.dependency_revision AS revision,v.content_hash AS "contentHash" FROM source_dependencies d JOIN source_versions v ON v.source_id=d.dependency_id AND v.revision=d.dependency_revision WHERE d.source_id=$1 AND d.revision=$2`,[source.id,revision]);
    const {question,aliases,answer,conditions,counterexamples}=source.metadata;
    return c.json({version:2,proposal:await saveProposal(pg(),{kind:source.kind,title:source.metadata['title']??source.title,body:source.body,dependencies,targetSourceId:source.id,expectedSourceRevision:source.current_revision,
      ...(source.kind==='faq'?{faq:{question,aliases,answer,conditions,counterexamples}}:{})})},201);
  });
  app.post('/sources/:id/withdraw',async c=>{const body=object(await knowledgeJson(c));return c.json({version:2,jobId:(await pg().postgres.query<{id:string}>('SELECT knowpilot.withdraw_source($1,$2) AS id',[c.req.param('id'),revisionNumber(body['expectedRevision'])]))[0]!.id});});
  app.post('/sources/:id/visibility',async c=>{
    const body=object(await knowledgeJson(c));if(body['visibility']!=='workspace'&&body['visibility']!=='private')throw new AppError('invalid_argument','请选择可见范围。');
    await pg().postgres.query('SELECT knowpilot.set_document_visibility($1,$2,$3,$4)',[c.req.param('id'),revisionNumber(body['expectedRevision']),revisionNumber(body['expectedOrganizationRevision']),body['visibility']]);
    return c.json({version:2,updated:true,reindexed:false});
  });
  app.get('/index-jobs',async c=>{
    const jobs=await pg().postgres.query(`SELECT o.id,o.source_id AS "sourceId",s.title,o.revision,o.status,o.attempt,o.error_code AS "errorCode",o.diagnostics,
      o.point_count AS "pointCount",o.dense_count AS "denseCount",o.updated_at AS "updatedAt" FROM index_outbox o JOIN platform_sources s ON s.id=o.source_id
      ORDER BY o.updated_at DESC,o.id LIMIT 100`);
    return c.json({version:2,jobs});
  });
  return app;
}
