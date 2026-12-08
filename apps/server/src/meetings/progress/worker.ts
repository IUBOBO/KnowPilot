import {forPendingActors} from '../../db/worker-context.ts';
import {actorPredicate} from '../../db/dialect.ts';
import { cursorColumn } from '../../db/dialect.ts';
import { createHash,randomUUID } from 'node:crypto';
import { existsSync,lstatSync,mkdirSync,readdirSync,unlinkSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '../../config.ts';
import { withWriteTransaction,type Db } from '../../db/index.ts';
import { parsePrivateMaterial } from '../submissions/worker.ts';

const parseBudget=45000;
export async function runProgressMaterial(db:Db,cfg:AppConfig,now=Date.now(),timeout=parseBudget){
  const directory=join(tmpdir(),'knowpilot-progress-'+createHash('sha256').update(cfg.dbPath).digest('hex').slice(0,24));
  const job=(await withWriteTransaction(db,async ()=>{
    if(!existsSync(directory))mkdirSync(directory,{recursive:true,mode:0o700});
    if(lstatSync(directory).isSymbolicLink()||!lstatSync(directory).isDirectory())throw Error('私有解析目录异常。');
    const active=(await db.prepare("SELECT lease FROM progress_material_links WHERE status='processing' AND expires_at>?").all(now));
    const leases=new Set(active.map(r=>r.lease));
    for(const name of readdirSync(directory)){
      if(/^[\da-f-]{36}\.(pdf|docx|md|txt)$/.test(name)&&!leases.has(name.slice(0,36))){
        try{unlinkSync(join(directory,name));}catch{/* Windows may hold an expiring file lock. */}
      }
    }
    if(leases.size)return;
    (await db.prepare("UPDATE progress_material_links SET status='queued',lease=NULL,expires_at=NULL WHERE status='processing' AND expires_at<=?").run(now));
    const row=(await db.prepare(`SELECT id,ext,content FROM progress_material_links WHERE status='queued' AND EXISTS(SELECT 1 FROM research_progress_updates p WHERE p.id=progress_material_links.update_id AND ${actorPredicate(db,'p.owner_id')}) ORDER BY ${cursorColumn(db)} LIMIT 1`).get());
    if(!row)return;
    const token=randomUUID();
    (await db.prepare("UPDATE progress_material_links SET status='processing',lease=?,expires_at=? WHERE id=?").run(token,now+parseBudget+15000,String(row.id)));
    return {row,token};
  }));
  if(!job)return false;
  const {row,token}=job;
  let path:string|undefined;
  try{
    if(!['.md','.txt','.pdf','.docx'].includes(String(row.ext))||!(row.content instanceof Uint8Array))throw Error('原件不可读取。');
    path=join(directory,token+String(row.ext));
    writeFileSync(path,row.content,{mode:0o600,flag:'wx'});
    const blocks=await parsePrivateMaterial(path,cfg,Math.max(1,Math.min(timeout,parseBudget)));
    (await db.prepare("UPDATE progress_material_links SET status='ready',blocks_json=?,error=NULL,expires_at=NULL,lease=NULL WHERE id=? AND status='processing' AND lease=?").run(blocks,String(row.id),token));
  }catch(e){
    const safe=e instanceof Error&&/^(原件不可读取。|解析超时，请缩小文件后重试。|未能提取正文。|文件超过解析预算。|文件已加密，请提供解密副本。)$/.test(e.message)?e.message:'解析失败，请检查原件。';
    (await db.prepare("UPDATE progress_material_links SET status='failed',error=?,expires_at=NULL,lease=NULL WHERE id=? AND status='processing' AND lease=?").run(safe,String(row.id),token));
  }finally{if(path)try{unlinkSync(path);}catch{/* Recovered by the next lease sweep. */}}
  return true;
}
export function startProgressWorker(db:Db,cfg:AppConfig){
  let stopped=false,timer:ReturnType<typeof setTimeout>,running=Promise.resolve();
  const poll=()=>{running=forPendingActors(db,'progress-material',()=>runProgressMaterial(db,cfg)).catch(()=>console.error('进展材料暂时无法解析。'))
    .finally(()=>{if(!stopped)timer=setTimeout(poll,1500).unref();});};
  timer=setTimeout(poll,0).unref();
  return async()=>{stopped=true;clearTimeout(timer);await running;};
}
