import {readFile,realpath} from 'node:fs/promises';
import {AppError} from '@knowpilot/shared';
import type {Db} from '../db/index.ts';
import type {AppConfig} from '../config.ts';
import {isInside} from '../paths.ts';
import {resolveDocumentSource} from './source-path.ts';
import {getDocumentFile} from './repo.ts';
/** Authorization is rechecked after disk I/O; a symlink cannot escape the original root. */
export async function readDocumentOriginal(db:Db,cfg:AppConfig,id:string,revalidate?:()=>unknown|Promise<unknown>){
 const doc=await getDocumentFile(db,id);if(!doc)throw new AppError('not_found','原件不存在或不可访问。');
 if(!doc.sourcePath)throw new AppError('not_found','这份文档没有留存原件，可以阅读解析文本。');
 try{
  const [root,path]=await Promise.all([realpath(cfg.uploadDir),realpath(resolveDocumentSource(cfg,doc.sourcePath))]);
  if(!isInside(root,path))throw new AppError('permission_denied','原件路径不属于上传目录。');
  const bytes=new Uint8Array(await readFile(path));
  await revalidate?.();const fresh=await getDocumentFile(db,id);
  if(!fresh||fresh.sourcePath!==doc.sourcePath)throw new AppError('not_found','原件已变化或不可访问。');
  return {doc,bytes};
 }catch(error){if(error&&typeof error==='object'&&'code' in error&&error.code==='ENOENT')throw new AppError('not_found','原件不在磁盘上，请联系资料维护者。');throw error;}
}
