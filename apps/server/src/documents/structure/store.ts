import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile,copyFile,rename,stat} from 'node:fs/promises';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {AppError,validateDocumentIR,type DocumentIR} from '@knowpilot/shared';
import type {PgDatabase} from '../../db/pg-database.ts';
import {withWriteTransaction} from '../../db/index.ts';
import type {AppConfig} from '../../config.ts';
import {documentPathKey} from './path-key.ts';

const digest=(text:string)=>createHash('sha256').update(text).digest('hex');
export interface ParseArtifactRow extends Record<string,unknown>{parse_id:string;source_id:string;workspace_id:string;owner_id:string;revision_binding:number|null;original_hash:string;artifact_uri:string;artifact_hash:string;status:string;quality:DocumentIR['quality']}
export const documentArtifactRoot=(cfg:AppConfig)=>resolve(cfg.documentArtifactRoot??join(cfg.repoRoot,'data/document-artifacts'));
function artifactPath(cfg:AppConfig,uri:string){const root=documentArtifactRoot(cfg),path=resolve(cfg.documentArtifactSourceRoot??cfg.repoRoot,uri),rel=relative(root,path);if(!rel||rel.startsWith('..')||isAbsolute(rel))throw Error('Artifact path escapes private store');return path;}

export async function saveParseArtifact(db:PgDatabase,cfg:AppConfig,ir:DocumentIR,rawPath?:string){
 validateDocumentIR(ir);const identity=db.postgres.identity();if(!identity||identity.workspaceId!==ir.workspaceId)throw new AppError('permission_denied','解析工作区与当前身份不一致。');
 const doc=(await db.postgres.query<{content_hash:string}>(`SELECT content_hash FROM documents WHERE id=$1 AND (uploaded_by=$2 OR knowpilot.can_edit_source(id))`,[ir.sourceId,identity.userId]))[0];
 if(!doc||doc.content_hash!==ir.originalSha256)throw new AppError('invalid_argument','原件已变化或不能维护此文档。',{httpStatus:409});
 const text=JSON.stringify(ir),hash=digest(text),uri=relative(cfg.documentArtifactSourceRoot??cfg.repoRoot,join(documentArtifactRoot(cfg),documentPathKey(ir.workspaceId),documentPathKey(ir.sourceId),documentPathKey(ir.parseId),'ir.json')).replaceAll('\\','/'),target=artifactPath(cfg,uri),folder=resolve(target,'..');
 const staging=join(cfg.repoRoot,'tmp/artifact-staging',documentPathKey(ir.parseId)+'-'+randomUUID());await mkdir(staging,{recursive:true});
 await writeFile(join(staging,'ir.json'),text,{flag:'wx'});
 let rawHash:string|undefined;if(rawPath){const rawBytes=await readFile(rawPath);rawHash=createHash('sha256').update(rawBytes).digest('hex');await writeFile(join(staging,'docling.json'),rawBytes);}
 await writeFile(join(staging,'manifest.json'),JSON.stringify({version:1,parseId:ir.parseId,irSha256:hash,originalSha256:ir.originalSha256,parser:ir.parser,...(rawHash?{rawSha256:rawHash}:{})}));
 await mkdir(resolve(folder,'..'),{recursive:true});
 try{await rename(staging,folder);}catch(error){if(!['EEXIST','ENOTEMPTY','EPERM'].includes((error as NodeJS.ErrnoException).code??''))throw error;if(digest(await readFile(target,'utf8'))!==hash)throw new AppError('invalid_argument','同一解析标识已绑定不同制品。',{httpStatus:409});}
 return withWriteTransaction(db,async()=>{
  const prior=(await db.postgres.query<ParseArtifactRow>('SELECT * FROM source_parse_artifacts WHERE parse_id=$1',[ir.parseId]))[0];
  if(prior){if(prior.artifact_hash!==hash||prior.source_id!==ir.sourceId)throw new AppError('invalid_argument','解析标识冲突。',{httpStatus:409});return prior;}
  const {nodes,spans,...header}=ir;
  const rows=await db.postgres.query<ParseArtifactRow>(`INSERT INTO source_parse_artifacts(parse_id,workspace_id,owner_id,source_id,document_id,original_hash,artifact_uri,artifact_hash,parser,ir_header,quality,status)
   VALUES($1,$2,$3,$4,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10::jsonb,$11) RETURNING *`,[ir.parseId,ir.workspaceId,identity.userId,ir.sourceId,ir.originalSha256,uri,hash,JSON.stringify(ir.parser),JSON.stringify(header),JSON.stringify(ir.quality),ir.quality.state==='ready'?'candidate':'needs_review']);
  for(const node of nodes)await db.postgres.query(`INSERT INTO source_nodes(parse_id,node_id,parent_node_id,ordinal,kind,canonical_text,node_json) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)`,[ir.parseId,node.id,node.parentId,node.order,node.kind,node.text,JSON.stringify(node)]);
  for(const span of spans)await db.postgres.query(`INSERT INTO source_spans(parse_id,span_id,node_id,start_offset,end_offset,page_index,locator) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)`,[ir.parseId,span.id,span.nodeId,span.start,span.end,span.pageIndex,JSON.stringify(span)]);
  const projectedNodes=await db.postgres.query<{node_json:DocumentIR['nodes'][number]}>('SELECT node_json FROM source_nodes WHERE parse_id=$1 ORDER BY ordinal',[ir.parseId]);
  const projectedSpans=await db.postgres.query<{locator:DocumentIR['spans'][number]}>('SELECT locator FROM source_spans WHERE parse_id=$1',[ir.parseId]);
  if(!isDeepStrictEqual(projectedNodes.map(n=>n.node_json),nodes)||!isDeepStrictEqual(projectedSpans.map(s=>s.locator).sort((a,b)=>a.id.localeCompare(b.id)),[...spans].sort((a,b)=>a.id.localeCompare(b.id))))throw Error('Canonical projection mismatch');
  return rows[0]!;
 });
}

export async function loadParseArtifact(db:PgDatabase,cfg:AppConfig,parseId:string):Promise<{row:ParseArtifactRow;ir:DocumentIR}>{
 const row=(await db.postgres.query<ParseArtifactRow>('SELECT * FROM source_parse_artifacts WHERE parse_id=$1',[parseId]))[0];
 if(!row)throw new AppError('not_found','解析版本不存在或不可访问。');
 const path=artifactPath(cfg,row.artifact_uri);if((await stat(path)).size>100*1024**2)throw Error('Oversize canonical artifact');
 const text=await readFile(path,'utf8');if(digest(text)!==row.artifact_hash)throw new AppError('upstream_unavailable','文档结构校验失败，未使用异常制品。');
 const ir:unknown=JSON.parse(text);validateDocumentIR(ir);
 if(ir.parseId!==row.parse_id||ir.workspaceId!==row.workspace_id||ir.sourceId!==row.source_id||ir.originalSha256!==row.original_hash)throw Error('Artifact identity mismatch');
 return {row,ir};
}

export async function currentDocumentStructure(db:PgDatabase,cfg:AppConfig,sourceId:string,parseId?:string){
 const chosen=parseId??(await db.postgres.query<{active_parse_id:string|null}>('SELECT active_parse_id FROM platform_sources WHERE id=$1',[sourceId]))[0]?.active_parse_id;
 if(!chosen)throw new AppError('not_found','该资料尚未生成新版结构，可先使用原有正文或创建解析预览。');
 const result=await loadParseArtifact(db,cfg,chosen);if(result.row.source_id!==sourceId)throw new AppError('not_found','文档解析标识不匹配。');return result;
}
