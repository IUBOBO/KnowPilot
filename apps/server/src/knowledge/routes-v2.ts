import {listQuestionWatches,changeQuestionWatch} from '../chat/question-watches.ts';
import {listObjections,raiseObjection,resolveObjection} from './objections.ts';
import {saveMethod} from './save-method.ts';
import {hasPermission as canSaveMaterial} from '@knowpilot/shared';
import {getRulePeriod,saveRulePeriod,asOfDate,describePeriod,readRulePeriods} from './rule-period.ts';
import {changeRoundMaterial,revisionChecklist,type MaterialRole} from './revision-checklist.ts';
import { readKnowledgeJobs } from './job-status.ts';
import {chatRoutes} from '../chat/routes.ts';
import {previewDocumentChunks,confirmDocumentChunks,cancelDocumentChunks} from '../documents/chunk-preview.ts';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { Value } from 'typebox/value';
import { AppError,ReadKnowledgeSourceSchema,ConfirmKnowledgeGenerationSchema,negotiatePlatformProtocol,type AuthUser } from '@knowpilot/shared';
import type {MutableModels} from '@earendil-works/pi-ai';
import {previewKnowledgeModel,confirmKnowledgeModel} from './model-workflow.ts';
import {embeddingModelKey} from '../config.ts';
import {answerKnowledge} from './answer.ts';
import {createDirectory,moveSourceDirectory} from './directories.ts';
import {listKnowledgeSources} from './source-list.ts';
import {readDocumentOriginal} from '../documents/original.ts';
import {documentPreviewPdf} from '../documents/office-preview.ts';
import {createHash,randomUUID} from 'node:crypto';
import {withWriteTransaction} from '../db/index.ts';
import type { AppConfig } from '../config.ts';
import type { Db } from '../db/index.ts';
import { PgDatabase } from '../db/pg-database.ts';
import { readSourceRef,retrieveUnified } from '../retrieval/unified.ts';
import {assertSourceVersionReadable} from '../retrieval/history-dependencies.ts';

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
  app.use('/question-watches*',async(c,next)=>{
    if(!canSaveMaterial(c.get('user')!.role,'chat.use'))throw new AppError('permission_denied','当前账号没有问答权限。');
    return next();
  });
  app.get('/question-watches',async c=>{
    const turnId=c.req.query('turnId');
    const runId=c.req.query('runId');
    return c.json({items:await listQuestionWatches(pg(),{...(turnId?{turnId}:{}),...(runId?{runId}:{})})});
  });
  app.patch('/question-watches/:id',async c=>{
    const body=object(await knowledgeJson(c));
    await changeQuestionWatch(pg(),c.req.param('id'),body['action']);
    return c.json({ok:true});
  });
  app.get('/submissions/:id/revision-checklist',async c=>{
    const n=c.req.query('roundNo');
    return c.json(await revisionChecklist(pg(),c.get('user')!,c.req.param('id'),n===undefined?undefined:revisionNumber(Number(n))));
  });
  app.post('/submissions/:id/round-materials',async c=>{
    const b=object(await knowledgeJson(c));
    if(typeof b['documentId']!=='string'||!idPattern.test(b['documentId']))throw new AppError('invalid_argument','请选择有效文档。');
    await changeRoundMaterial(pg(),c.get('user')!,c.req.param('id'),revisionNumber(b['roundNo']),b['documentId'],revisionNumber(Number(b['revision'])),b['role'] as MaterialRole,false);
    return c.json({registered:true});
  });
  app.delete('/submissions/:id/round-materials/:documentId',async c=>{
    await changeRoundMaterial(pg(),c.get('user')!,c.req.param('id'),revisionNumber(Number(c.req.query('roundNo'))),c.req.param('documentId'),revisionNumber(Number(c.req.query('revision'))),c.req.query('role') as MaterialRole,true);
    return c.json({removed:true});
  });
  app.post('/sources/:id/methods',async c=>{
    if(!canSaveMaterial(c.get('user')!.role,'material.upload'))throw new AppError('permission_denied','当前账号无法保存资料。');
    return c.json(await saveMethod(pg(),config,c.req.param('id'),object(await knowledgeJson(c))),201);
  });
  app.get('/sources/:id/objections',async c=>c.json({items:await listObjections(pg(),c.req.param('id'))}));
  app.post('/sources/:id/objections',async c=>{
    const body=object(await knowledgeJson(c));
    return c.json({item:await raiseObjection(pg(),c.req.param('id'),revisionNumber(body['revision']),body['reason'],body['requestId'])},201);
  });
  app.post('/sources/:id/objections/:objectionId/resolve',async c=>{
    const body=object(await knowledgeJson(c));
    return c.json({item:await resolveObjection(pg(),c.req.param('id'),c.req.param('objectionId'),body['response'])});
  });
  app.get('/sources/:id/rule-period',async c=>c.json(await getRulePeriod(pg(),c.req.param('id'))));
  app.put('/sources/:id/rule-period',async c=>c.json(await saveRulePeriod(pg(),c.req.param('id'),object(await knowledgeJson(c)))));
  app.get('/sources',async c=>c.json(await listKnowledgeSources(pg(),c.req.query())));
  app.get('/sources/:id',async c=>{
    const id=c.req.param('id'),revision=c.req.query('revision');
    if(!idPattern.test(id)||revision&&!/^[1-9]\d{0,9}(?![\s\S])/.test(revision))throw new AppError('invalid_argument','来源编号或版本无效。');
    if(revision)revisionNumber(Number(revision));
    const rows=await pg().postgres.query(`SELECT s.id,s.workspace_id AS "workspaceId",s.kind,s.state,s.current_revision AS "currentRevision",s.active_generation AS "activeGeneration",knowpilot.can_edit_source(s.id) AS "canEdit",
      (s.workspace_id=knowpilot.current_workspace_id() AND s.state='published' AND s.kind='document'
       AND v.revision=s.current_revision AND s.owner_id<>knowpilot.current_user_id()) AS "canRaiseObjection",
      (s.workspace_id=knowpilot.current_workspace_id() AND s.state='published' AND s.kind='document'
       AND s.owner_id=knowpilot.current_user_id()) AS "canResolveObjections",v.revision,v.content_hash AS "contentHash",
      coalesce(v.metadata->>'title',s.title) AS title,v.body,v.metadata,v.created_at AS "createdAt"
      FROM platform_sources s JOIN source_versions v ON v.source_id=s.id AND v.revision=coalesce($2::integer,s.current_revision) WHERE s.id=$1`,[id,revision??null]);
    if(!rows[0])throw new AppError('not_found','来源不存在或不可访问。');
    await assertSourceVersionReadable(pg(),id,Number(rows[0].revision));
    const day=asOfDate(''),rule=(await readRulePeriods(pg(),[id],day))[0];
    return c.json({version:2,source:{...rows[0],...(rule&&{ruleStatus:describePeriod(rule,day)})}});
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
      await assertSourceVersionReadable(pg(),id,revision);
      return source.hash;
    };
    const expectedHash=await validate();const {doc,bytes}=await readDocumentOriginal(pg(),config,id,validate,revision);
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
    return c.json({version:2,...await readSourceRef(pg(),body.source,!body.history,c.get('user')!)});
  });
  app.post('/retrieval',async c=>c.json(await retrieveUnified(pg(),config,await knowledgeJson(c))));
  app.get('/directories',async c=>c.json({version:2,directories:await pg().postgres.query('SELECT id,parent_id AS "parentId",name,visibility,revision FROM knowledge_directories ORDER BY name,id')}));
  app.get('/knowledge-reviewers',async c=>c.json({version:2,reviewers:await pg().postgres.query('SELECT user_id AS "userId",display_name AS "displayName" FROM knowpilot.knowledge_reviewers()')}));
  async function requireVisibleEditableSource(id:string, lock=false){
    const rows=await pg().postgres.query(`SELECT id FROM platform_sources
      WHERE id=$1 AND workspace_id=knowpilot.current_workspace_id() AND knowpilot.can_edit_source(id) ${lock?'FOR UPDATE':''}`,[id]);
    if(!rows.length)throw new AppError('not_found','资料不可维护。');
  }
  app.get('/sources/:id/grants',async c=>{
    await requireVisibleEditableSource(c.req.param('id'));
    return c.json({version:2,grants:await pg().postgres.query('SELECT id,grantee_workspace_id AS "workspaceId",grantee_user_id AS "userId",revision,revoked_at AS "revokedAt" FROM resource_grants WHERE source_id=$1 ORDER BY id',[c.req.param('id')])});
  });
  app.post('/sources/:id/review-request',async c=>{const b=object(await knowledgeJson(c));if(typeof b['reviewerId']!=='string'||!idPattern.test(b['reviewerId'])||b['confirmed']!==true)throw new AppError('invalid_argument','请选择审核者并确认单独开放资料。');const rows=await pg().postgres.query<{id:string}>('SELECT knowpilot.request_document_review($1,$2,$3) AS id',[c.req.param('id'),b['reviewerId'],revisionNumber(b['expectedRevision'])]);return c.json({version:2,grantId:rows[0]!.id});});
  app.post('/sources/:id/grants', () => { throw new AppError('not_found','当前资料库仅支持全员共享或单独授权。',{httpStatus:410}); });
  app.post('/sources/:id/grants/:grantId/revoke',async c=>{
    const b=object(await knowledgeJson(c)), source=c.req.param('id'), grantId=c.req.param('grantId');
    await withWriteTransaction(pg(),async()=>{
      await requireVisibleEditableSource(source,true);
      const grant=await pg().postgres.query('SELECT id FROM resource_grants WHERE id=$1 AND source_id=$2',[grantId,source]);
      if(!grant.length)throw new AppError('not_found','授权不存在。');
      await pg().postgres.query('SELECT knowpilot.revoke_source_grant($1,$2)',[grantId,revisionNumber(b['expectedRevision'])]);
    });
    return c.json({version:2,revoked:true});
  });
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
      const source=(await pg().postgres.query<{workspace_id:string}>(`UPDATE platform_sources SET pending_generation=$3,pending_revision=current_revision WHERE id=$1 AND kind='document' AND current_revision=$2 AND state='published' AND pending_generation IS NULL AND knowpilot.can_edit_source(id) RETURNING workspace_id`,[c.req.param('id'),revision,generation]))[0];
      if(!source)throw new AppError('invalid_argument','资料版本已变化或已有索引任务。',{httpStatus:409});
      await pg().postgres.query(`INSERT INTO index_outbox(id,workspace_id,source_id,revision,generation,action,model_key) VALUES($1,$2,$3,$4,$5,'upsert',$6)`,[jobId,source.workspace_id,c.req.param('id'),revision,generation,embeddingModelKey(config)]);
    });return c.json({version:2,jobId});
  });
  app.post('/answers/resolve',async c=>{
    const body=object(await knowledgeJson(c));if(typeof body['query']!=='string'||body['sourceIds']!==undefined&&(!Array.isArray(body['sourceIds'])||body['sourceIds'].length>100||body['sourceIds'].some(s=>typeof s!=='string'||!idPattern.test(s)))||body['conditions']!==undefined&&(!Array.isArray(body['conditions'])||body['conditions'].length>20||body['conditions'].some(s=>typeof s!=='string')))throw new AppError('invalid_argument','问答参数无效。');
    return c.json(await answerKnowledge(pg(),config,body['query'],body['sourceIds'] as string[]|undefined,body['conditions'] as string[]|undefined,{},c.get('user')!));
  });
  app.post('/generation/preview',async c=>c.json(await previewKnowledgeModel({db:pg(),config,models},await knowledgeJson(c))));
  app.post('/generation/confirm',async c=>{const body=await knowledgeJson(c);if(!Value.Check(ConfirmKnowledgeGenerationSchema,body))throw new AppError('invalid_argument','请确认本次模型授权。');return c.json(await confirmKnowledgeModel(pg(),body.consentId,body.idempotencyKey),202);});
  app.post('/sources/:id/chunks/preview',async c=>c.json(await previewDocumentChunks(pg(),config,c.req.param('id'),await knowledgeJson(c))));
  app.post('/chunk-previews/:id/confirm',async c=>{const body=object(await knowledgeJson(c));if(body['confirmed']!==true)throw new AppError('invalid_argument','请确认按预览重建分块。');return c.json(await confirmDocumentChunks(pg(),config,c.req.param('id')),202);});
  app.post('/chunk-previews/:id/cancel',async c=>c.json(await cancelDocumentChunks(pg(),c.req.param('id'))));
  app.get('/knowledge-jobs',async c=>{
    if(c.req.query('view')==='active-count'){
      const [row]=await pg().postgres.query<{activeCount:number}>(`SELECT count(*)::int AS "activeCount" FROM platform_jobs
        WHERE kind='answer' AND status IN ('queued','running')`);
      return c.json({version:2,activeCount:row!.activeCount});
    }
    const summary=c.req.query('view')==='summary';
    return c.json({version:2,jobs:await readKnowledgeJobs(pg(),{summary})});
  });
  app.get('/knowledge-jobs/:id',async c=>{
    const id=c.req.param('id');
    if(!idPattern.test(id))throw new AppError('invalid_argument','任务 ID 无效。');
    const [job]=await readKnowledgeJobs(pg(),{id,summary:c.req.query('view')==='summary'});
    if(!job)throw new AppError('not_found','任务不存在或当前账号无权查看。');
    return c.json({version:2,job});
  });
  app.post('/knowledge-jobs/:id/cancel',async c=>{
    await pg().postgres.query(`UPDATE model_consents SET revoked_at=now() WHERE id IN (SELECT consent_id FROM platform_jobs WHERE id=$1 AND kind='answer')`,[c.req.param('id')]);
    const rows=await pg().postgres.query(`UPDATE platform_jobs SET cancel_requested=true,status=CASE WHEN status='queued' THEN 'cancelled' ELSE status END,updated_at=now() WHERE id=$1 AND kind='answer' AND status IN ('queued','running') RETURNING id`,[c.req.param('id')]);
    return c.json({version:2,cancelled:rows.length>0});
  });
  app.get('/sources/:id/dependencies',async c=>{
    const raw=c.req.query('revision'),revision=raw===undefined?null:revisionNumber(Number(raw));
    const sources=await pg().postgres.query(`SELECT d.dependency_id AS "sourceId",d.dependency_revision AS revision,v.content_hash AS "contentHash",s.title,s.kind,s.current_revision AS "currentRevision",knowpilot.source_is_grounded(s.id,d.dependency_revision) AS grounded
      FROM source_dependencies d JOIN platform_sources s ON s.id=d.dependency_id JOIN source_versions v ON v.source_id=s.id AND v.revision=d.dependency_revision
      WHERE d.source_id=$1 AND d.revision=coalesce($2::integer,(SELECT current_revision FROM platform_sources WHERE id=$1))`,[c.req.param('id'),revision]);
    return c.json({version:2,sources});
  });
  app.post('/sources/:id/withdraw',async c=>{
    const body=object(await knowledgeJson(c)), id=c.req.param('id');
    const jobId=await withWriteTransaction(pg(),async()=>{
      await requireVisibleEditableSource(id,true);
      return (await pg().postgres.query<{id:string}>('SELECT knowpilot.withdraw_source($1,$2) AS id',[id,revisionNumber(body['expectedRevision'])]))[0]!.id;
    });
    return c.json({version:2,jobId});
  });
  app.post('/sources/:id/visibility',async c=>{
    const body=object(await knowledgeJson(c));if(body['visibility']!=='workspace'&&body['visibility']!=='private')throw new AppError('invalid_argument','请选择可见范围。');
    await pg().postgres.query('SELECT knowpilot.set_document_visibility($1,$2,$3,$4)',[c.req.param('id'),revisionNumber(body['expectedRevision']),revisionNumber(body['expectedOrganizationRevision']),body['visibility']]);
    return c.json({version:2,updated:true,reindexed:false});
  });
  app.get('/index-jobs',async c=>{
    const source = c.req.query('source') ?? null;
    if (source !== null && !idPattern.test(source)) throw new AppError('invalid_argument','资料编号无效。');
    const jobs=await pg().postgres.query(`SELECT o.id,o.source_id AS "sourceId",s.title,o.revision,o.status,o.attempt,o.error_code AS "errorCode",o.diagnostics,
      (o.status='failed' AND o.generation=s.pending_generation AND knowpilot.can_edit_source(s.id)) IS TRUE AS "canRetry",
      o.point_count AS "pointCount",o.dense_count AS "denseCount",o.updated_at AS "updatedAt"
      FROM index_outbox o JOIN platform_sources s ON s.id=o.source_id
      WHERE s.kind='document' AND ($1::text IS NULL OR s.id=$1)
      ORDER BY o.updated_at DESC,o.id LIMIT 100`, [source]);
    return c.json({version:2,jobs});
  });
  return app;
}
