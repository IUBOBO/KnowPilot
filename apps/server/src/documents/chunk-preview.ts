import {workspaceRagProfile} from '../retrieval/profile.ts';
import {randomUUID,createHash} from 'node:crypto';
import {mkdir,writeFile,rm} from 'node:fs/promises';
import {join,extname} from 'node:path';
import {Value} from 'typebox/value';
import {AppError,ChunkConfigSchema,type ChunkConfig} from '@knowpilot/shared';
import type {PgDatabase} from '../db/pg-database.ts';
import {withWriteTransaction} from '../db/index.ts';
import {embeddingModelKey,type AppConfig} from '../config.ts';
import {stageSourceVersion} from '../indexing/sources.ts';
import {readDocumentOriginal} from './original.ts';
import {extractDocument} from './extract.ts';
import {chunkDocument,type DocumentChunk} from './chunk.ts';
import {blobToVec} from './embed.ts';

type PreviewChunk=DocumentChunk&{id:string};
type Preview={id:string;source_id:string;expected_revision:number;original_hash:string;config:ChunkConfig;chunks:PreviewChunk[];state:string;result:unknown;live:boolean};
async function editable(db:PgDatabase,id:string){
 const row=(await db.postgres.query<{title:string;current_revision:number;visibility:'private'|'workspace';metadata:Record<string,unknown>;content_hash:string}>(`SELECT s.title,s.current_revision,s.visibility,v.metadata,d.content_hash FROM platform_sources s
 JOIN source_versions v ON v.source_id=s.id AND v.revision=s.current_revision JOIN documents d ON d.id=s.id
 WHERE s.id=$1 AND s.kind='document' AND s.state='published' AND knowpilot.can_edit_source(s.id)`,[id]))[0];
 if(!row)throw new AppError('not_found','文档不存在或不能重建。');return row;
}
export async function previewDocumentChunks(db:PgDatabase,cfg:AppConfig,id:string,input:unknown){
 if(!Value.Check(ChunkConfigSchema,input)||input.minChars>=Math.min(input.cjkMaxChars,input.latinMaxChars))throw new AppError('invalid_argument','分块参数无效。');
 if((await workspaceRagProfile(db))==='rag-v2'||(await db.postgres.query('SELECT id FROM platform_sources WHERE id=$1 AND active_parse_id IS NOT NULL',[id])).length)throw new AppError('invalid_argument','此资料采用新版父子分块，请从文档解析与分块生成候选预览。',{httpStatus:409});
 const source=await editable(db,id),original=await readDocumentOriginal(db,cfg,id),hash=createHash('sha256').update(original.bytes).digest('hex');
 if(hash!==source.content_hash||hash!==source.metadata['originalHash'])throw new AppError('invalid_argument','原件已变化，请重新上传并核对。',{httpStatus:409});
 const previewId=randomUUID(),folder=join(cfg.repoRoot,'tmp/chunk-preview');await mkdir(folder,{recursive:true});
 const path=join(folder,previewId+extname(original.doc.fileName??original.doc.sourcePath??'original.txt'));
 let parsed;try{await writeFile(path,original.bytes,{flag:'wx'});parsed=await extractDocument(path,{ocr:{enabled:cfg.ocrEnabled,maxPages:cfg.ocrMaxPages}});}finally{await rm(path,{force:true});}
 const parts=chunkDocument(parsed.blocks,input);if(!parts.length||parts.length>10000)throw new AppError('invalid_argument','未提取到可重建文字，或分块过多，请调整参数。');
 const old=await db.postgres.query<{id:string;body:string;locator:Record<string,unknown>}>('SELECT id,body,locator FROM source_parts WHERE source_id=$1 AND revision=$2 ORDER BY ordinal',[id,source.current_revision]);
 const ids=new Map<string,string[]>();for(const p of old){const key=JSON.stringify([p.body,p.locator['page']??null,p.locator['sectionPath']??[]]);const list=ids.get(key)??[];list.push(p.id);ids.set(key,list);}
 const chunks=parts.map(p=>({...p,id:ids.get(JSON.stringify([p.text,p.page,p.sectionPath]))?.shift()??randomUUID()}));
 const fresh=await editable(db,id);if(fresh.current_revision!==source.current_revision)throw new AppError('invalid_argument','文档版本已变化，请重新预览。',{httpStatus:409});
 await original.recheck();
 const actor=db.postgres.identity()!;
 await db.postgres.query(`INSERT INTO document_chunk_previews(id,workspace_id,owner_id,source_id,expected_revision,original_hash,config,chunks,warnings) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb)`,[previewId,actor.workspaceId,actor.userId,id,source.current_revision,hash,JSON.stringify(input),JSON.stringify(chunks),JSON.stringify(parsed.warnings)]);
 return {version:2,previewId,expectedRevision:source.current_revision,oldChunkCount:old.length,chunkCount:chunks.length,unchangedCount:chunks.filter(c=>old.some(p=>p.id===c.id)).length,chunks,warnings:parsed.warnings,expiresInMinutes:30};
}
export async function confirmDocumentChunks(db:PgDatabase,cfg:AppConfig,id:string){
 return withWriteTransaction(db,async()=>{
  const preview=(await db.postgres.query<Preview&Record<string,unknown>>('SELECT *,expires_at>now() AS live FROM document_chunk_previews WHERE id=$1 FOR UPDATE',[id]))[0];
  if(!preview)throw new AppError('not_found','分块预览不存在。');if(preview.state==='confirmed')return preview.result;
  if(!preview.live||preview.state!=='preview')throw new AppError('invalid_argument','分块预览已取消或过期，请重新预览。');
  if((await workspaceRagProfile(db))==='rag-v2'||(await db.postgres.query('SELECT id FROM platform_sources WHERE id=$1 AND active_parse_id IS NOT NULL',[preview.source_id])).length)throw new AppError('invalid_argument','解析方式已更新，请重新生成新版候选预览。',{httpStatus:409});
  const source=await editable(db,preview.source_id);
  if(source.current_revision!==preview.expected_revision||source.content_hash!==preview.original_hash)throw new AppError('invalid_argument','文档版本已变化，请重新预览。',{httpStatus:409});
  const original=await readDocumentOriginal(db,cfg,preview.source_id);
  if(createHash('sha256').update(original.bytes).digest('hex')!==preview.original_hash)throw new AppError('invalid_argument','原件已变化，未重建。',{httpStatus:409});
  const old=await db.postgres.query<{id:string;embedding:Uint8Array|null;embedding_dim:number|null;embedding_model:string|null}>('SELECT id,embedding,embedding_dim,embedding_model FROM source_parts WHERE source_id=$1 AND revision=$2',[preview.source_id,source.current_revision]);
  const byId=new Map(old.map(p=>[p.id,p]));
  const result=await stageSourceVersion(db,{sourceId:preview.source_id,kind:'document',title:source.title,body:preview.chunks.map(c=>c.text).join('\n\n'),metadata:{...source.metadata,chunkConfig:preview.config,chunkPreviewId:id},visibility:source.visibility,
   expectedRevision:preview.expected_revision,replaceFailedGeneration:true,modelKey:embeddingModelKey(cfg),parts:preview.chunks.map(c=>{const p=byId.get(c.id);return {id:c.id,body:c.text,locator:{chunkId:c.id,page:c.page,sectionPath:c.sectionPath,tokenCount:c.tokenCount},recordKind:'document_chunk',...(p?.embedding&&p.embedding_dim&&p.embedding_model?{vector:blobToVec(p.embedding,p.embedding_dim),vectorModel:p.embedding_model}:{})};})});
  await db.postgres.query("UPDATE document_chunk_previews SET state='confirmed',result=$2::jsonb WHERE id=$1",[id,JSON.stringify({version:2,...result})]);return {version:2,...result};
 });
}
export async function cancelDocumentChunks(db:PgDatabase,id:string){await db.postgres.query("UPDATE document_chunk_previews SET state='cancelled' WHERE id=$1 AND state='preview'",[id]);return {version:2,cancelled:true};}
