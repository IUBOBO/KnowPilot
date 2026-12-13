import { createHash } from 'node:crypto';
import { AppError } from '@knowpilot/shared';
import type { PgDatabase } from '../db/pg-database.ts';
import { embeddingModelKey, type AppConfig } from '../config.ts';
import { stageSourceVersion } from '../indexing/sources.ts';

function field(body:Record<string,unknown>,key:string,maximum:number,required=true):string {
  const value=body[key];
  if(value===undefined&&!required)return '';
  if(typeof value!=='string'||value.includes('\0')||value.length>maximum||(required&&!value.trim()))
    throw new AppError('invalid_argument','请填写标题、原文摘录与操作步骤，并核对字数。');
  return value.trim();
}

export async function saveMethod(db:PgDatabase,config:AppConfig,sourceId:string,input:Record<string,unknown>) {
  const who=db.postgres.identity();
  if(!who)throw new AppError('unauthenticated','请登录后保存。');
  const revision=Number(input.revision);
  if(!Number.isSafeInteger(revision)||revision<1)throw new AppError('invalid_argument','资料版本无效。');
  const title=field(input,'title',200),quote=field(input,'quote',4000),steps=field(input,'steps',6000);
  const conditions=field(input,'conditions',3000,false),result=field(input,'result',3000,false);
  // The advisory lock serializes clicks on the same method. A fresh snapshot after the lock sees an earlier save.
  return db.postgres.transaction(async()=>{
    const [source]=await db.postgres.query<{title:string;content_hash:string}>(`SELECT s.title,v.content_hash FROM platform_sources s
      JOIN source_versions v ON v.source_id=s.id AND v.revision=s.current_revision WHERE s.id=$1 AND s.kind='document'
      AND s.current_revision=$2 AND knowpilot.source_is_grounded(s.id,$2)
      AND (strpos(v.body,$3)>0 OR EXISTS(SELECT 1 FROM source_parts p WHERE p.source_id=s.id AND p.revision=$2 AND strpos(p.body,$3)>0))`,[sourceId,revision,quote]);
    if(!source)throw new AppError('invalid_argument','无法在当前可访问的资料版本中核对摘录，请重新选择原文。',{httpStatus:409});
    const sections=[
      ['出处',source.title+' · 版本 '+revision+'\n'+quote],
      ['操作步骤',steps],['适用条件',conditions],['验证结果',result],
    ].filter(([,value])=>value);
    const text=sections.map(([name,value])=>'## '+name+'\n'+value).join('\n\n');
    const key=createHash('sha256').update(JSON.stringify([who.workspaceId,who.userId,sourceId,revision,title,text])).digest('hex');
    const id='method-'+key;
    await db.postgres.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[id]);
    const [existing]=await db.postgres.query<{state:string}>('SELECT state FROM platform_sources WHERE id=$1',[id]);
    if(existing) {
      if(existing.state==='deleted'||existing.state==='withdrawn')throw new AppError('invalid_argument','此版本的方法已撤回。',{httpStatus:409});
      return {sourceId:id};
    }
    await stageSourceVersion(db,{sourceId:id,kind:'document',visibility:'private',title,body:text,
      dependencies:[{sourceId,revision,contentHash:source.content_hash}],modelKey:embeddingModelKey(config),
      metadata:{origin:'saved-method',material:'sop',originalHash:createHash('sha256').update(text).digest('hex'),fileName:title+'.md'},
      parts:sections.map(([heading,value],i)=>({id:id+'-'+i,body:value!,recordKind:'document_chunk',
        locator:{chunkId:id+'-'+i,page:null,sectionPath:[heading]}}))});
    await db.postgres.query(`INSERT INTO documents(id,workspace_id,uploaded_by,title,material,status,created_at,content_hash,file_name,byte_size)
      VALUES($1,$2,$3,$4,'sop','ready',now(),$5,$6,$7)`,[id,who.workspaceId,who.userId,title,createHash('sha256').update(text).digest('hex'),title+'.md',Buffer.byteLength(text)]);
    return {sourceId:id};
  }).catch(error=>{
    if(error?.code==='23505'&&error.constraint==='platform_sources_pkey')
      throw new AppError('invalid_argument','这个方法版本已移除，请重新核对后另存。',{httpStatus:409});
    throw error;
  });
}
