import {readFile,realpath} from 'node:fs/promises';
import {AppError} from '@knowpilot/shared';
import {PgDatabase} from '../db/pg-database.ts';
import type {Db} from '../db/index.ts';
import type {AppConfig} from '../config.ts';
import {isInside} from '../paths.ts';
import {assertSourceVersionReadable} from '../retrieval/history-dependencies.ts';
import {resolveDocumentSource} from './source-path.ts';
import {getDocumentFile} from './repo.ts';

/** Authorization is rechecked after disk I/O and by callers after converting a preview. */
export async function readDocumentOriginal(db:Db,cfg:AppConfig,id:string,revalidate?:()=>unknown|Promise<unknown>,requestedRevision?:number){
 const doc=await getDocumentFile(db,id);
 if(!doc)throw new AppError('not_found','原件不存在或不可访问。');
 const pg=db instanceof PgDatabase?db:undefined;
 // A freshly uploaded file can be opened by its uploader before its first version is staged.
 const version=pg?(await pg.postgres.query<{revision:number}>(`SELECT v.revision FROM platform_sources s
   JOIN source_versions v ON v.source_id=s.id AND v.revision=coalesce($2::integer,s.current_revision) WHERE s.id=$1`,[id,requestedRevision??null]))[0]:undefined;
 const recheck=async()=>{
   await revalidate?.();
   const fresh=await getDocumentFile(db,id);
   if(!fresh||fresh.sourcePath!==doc.sourcePath||fresh.indexVersion!==doc.indexVersion)throw new AppError('not_found','原件已变化或不可访问。');
   if(pg && version)await assertSourceVersionReadable(pg,id,version.revision);
 };
 if(!doc.sourcePath && pg && version){
   const [text]=await pg.postgres.query<{body:string}>(`SELECT v.body FROM source_versions v
     JOIN documents d ON d.id=v.source_id AND d.content_hash=v.content_hash
     WHERE v.source_id=$1 AND v.revision=$2 AND v.metadata->>'origin' IN ('converted-knowledge','saved-method')`,[id,version.revision]);
   if(text){await recheck();return {doc,bytes:new TextEncoder().encode(text.body),recheck};}
 }
 if(!doc.sourcePath)throw new AppError('not_found','这份文档没有留存原件，可以阅读解析文本。');
 try{
  const [root,path]=await Promise.all([realpath(cfg.uploadDir),realpath(resolveDocumentSource(cfg,doc.sourcePath))]);
  if(!isInside(root,path))throw new AppError('permission_denied','原件路径不属于上传目录。');
  const bytes=new Uint8Array(await readFile(path));
  await recheck();
  return {doc,bytes,recheck};
 }catch(error){if(error&&typeof error==='object'&&'code' in error&&error.code==='ENOENT')throw new AppError('not_found','原件不在磁盘上，请联系资料维护者。');throw error;}
}
