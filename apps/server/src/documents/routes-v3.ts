import {Hono} from 'hono';
import {bodyLimit} from 'hono/body-limit';
import {AppError,hasPermission,type AuthUser} from '@knowpilot/shared';
import type {Db} from '../db/index.ts';
import {PgDatabase} from '../db/pg-database.ts';
import type {AppConfig} from '../config.ts';
import {resolveEvidenceV3} from '../retrieval/resolve-evidence.ts';
import {currentDocumentStructure} from './structure/store.ts';
import {knowledgeJson} from '../knowledge/routes-v2.ts';
import {createParseRequest,getParseRequest,cancelParseRequest,previewParseRequest,activateParseRequest} from './parse-jobs.ts';
import {retrieveUnified} from '../retrieval/unified.ts';
import {rollbackDocumentVersion} from './rollback.ts';
type Env={Variables:{user:AuthUser|null}};
export function documentRoutesV3(db:Db,cfg:AppConfig){
 const app=new Hono<Env>(),pg=()=>{if(!(db instanceof PgDatabase))throw new AppError('upstream_unavailable','新版解析需要知识平台数据库。');return db;};
 app.use('*',bodyLimit({maxSize:1024*1024}));
 app.use('*',async(c,next)=>{const user=c.get('user');if(!user)throw new AppError('unauthenticated','请先登录。');if(!hasPermission(user.role,'knowledge.read'))throw new AppError('permission_denied','没有知识库读取权限。');if(c.req.header('x-knowpilot-protocol')!=='3')throw new AppError('invalid_argument','请使用新版引用协议 3。');c.header('Cache-Control','private, no-store');pg();await next();});
 app.post('/evidence/resolve',async c=>c.json(await resolveEvidenceV3(pg(),cfg,await knowledgeJson(c))));
 app.get('/documents/:id/structure',async c=>{const {ir,row}=await currentDocumentStructure(pg(),cfg,c.req.param('id'),c.req.query('parseId'));return c.json({version:3,ir,status:row.status,revision:row.revision_binding});});
 app.post('/documents/:id/parse-jobs',async c=>{const b=await knowledgeJson(c);if(!b||typeof b!=='object'||Array.isArray(b))throw new AppError('invalid_argument','解析参数无效。');return c.json(await createParseRequest(pg(),c.req.param('id'),b as Record<string,unknown>),202);});
 app.get('/documents/:id/parse-jobs',async c=>{const rows=await pg().postgres.query<{id:string}>('SELECT id FROM document_parse_requests WHERE document_id=$1 ORDER BY created_at DESC LIMIT 10',[c.req.param('id')]);return c.json({version:3,items:await Promise.all(rows.map(r=>getParseRequest(pg(),r.id)))});});
 app.get('/parse-jobs/:id',async c=>c.json(await getParseRequest(pg(),c.req.param('id'))));
 app.post('/parse-jobs/:id/cancel',async c=>c.json(await cancelParseRequest(pg(),c.req.param('id'))));
 app.get('/parse-jobs/:id/preview',async c=>c.json(await previewParseRequest(pg(),cfg,c.req.param('id'))));
 app.post('/parse-jobs/:id/activate',async c=>{const b=await knowledgeJson(c);if(!b||typeof b!=='object'||!('confirmed'in b)||b.confirmed!==true)throw new AppError('invalid_argument','请确认使用该候选建立索引；正式版本会在索引就绪后替换。');return c.json(await activateParseRequest(pg(),cfg,c.req.param('id')),202);});
 app.post('/retrieval-preview',async c=>{const b=await knowledgeJson(c);if(!b||typeof b!=='object'||!('query'in b)||typeof b.query!=='string'||b.query.length>2000||!('sourceId'in b)||typeof b.sourceId!=='string')throw new AppError('invalid_argument','检索预览参数无效。');return c.json(await retrieveUnified(pg(),cfg,{version:2,workspaceId:pg().postgres.identity()!.workspaceId,query:b.query,sourceIds:[b.sourceId],requestedStrategy:'hybrid',limit:8},{profile:'rag-v2',evidenceProtocol:3}));});
 app.post('/documents/:id/rollback',async c=>{const b=await knowledgeJson(c) as Record<string,unknown>;if(!b||b['confirmed']!==true)throw new AppError('invalid_argument','请确认以历史内容建立一个新的正式版本。');return c.json({version:3,...await rollbackDocumentVersion(pg(),cfg,c.req.param('id'),{expectedRevision:b['expectedRevision'] as number,targetRevision:b['targetRevision'] as number,expectedGeneration:b['expectedGeneration'] as string})},202);});
 return app;
}
