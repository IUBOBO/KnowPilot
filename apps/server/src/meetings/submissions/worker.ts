import {forPendingActors} from '../../db/worker-context.ts';
import {actorPredicate} from '../../db/dialect.ts';
import { cursorColumn } from '../../db/dialect.ts';
import { fork } from 'node:child_process';
import { createHash,randomUUID } from 'node:crypto';
import { chmodSync,existsSync,lstatSync,mkdirSync,readdirSync,unlinkSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppConfig } from '../../config.ts';
import { withWriteTransaction,type Db } from '../../db/index.ts';

const TIMEOUT=45000;
type Job={id:string;ext:string;content:Uint8Array;token:string};
async function claim(db:Db):Promise<Job|undefined> {
  return (await withWriteTransaction(db,async ()=>{
    const now=Date.now();
    (await db.prepare("UPDATE meeting_materials SET status='queued',lease=NULL,expires_at=NULL WHERE status='processing' AND expires_at<=?").run(now));
    if((await db.prepare("SELECT 1 FROM meeting_materials WHERE status='processing'").get()))return;
    const row=(await db.prepare(`SELECT m.id,m.ext,f.content FROM meeting_materials m LEFT JOIN meeting_material_originals f ON f.material_id=m.id WHERE m.status='queued' AND ${actorPredicate(db,'m.owner_id')} ORDER BY ${cursorColumn(db, "m")} LIMIT 1`).get());
    if(!row)return;
    if(!(row.content instanceof Uint8Array)){
      (await db.prepare("UPDATE meeting_materials SET status='failed',error='原件已丢失，请替换材料。' WHERE id=?").run(String(row.id)));return;
    }
    const token=randomUUID();
    (await db.prepare("UPDATE meeting_materials SET status='processing',lease=?,expires_at=? WHERE id=?").run(token,now+TIMEOUT+15000,String(row.id)));
    return {id:String(row.id),ext:String(row.ext),content:row.content,token};
  }));
}
async function scratch(db:Db,cfg:AppConfig) {
  const root=join(tmpdir(),'knowpilot-material-'+createHash('sha256').update(cfg.dbPath).digest('hex').slice(0,24));
  mkdirSync(root,{recursive:true,mode:0o700});
  if(lstatSync(root).isSymbolicLink()||!lstatSync(root).isDirectory())throw new Error('私有解析目录不可用。');
  if(process.platform!=='win32') chmodSync(root,0o700);
  // Claim and cleanup use the same SQLite write fence. A worker never writes under another lease.
  (await withWriteTransaction(db,async ()=>{
    for(const name of readdirSync(root)){
      if(!/^[\da-f-]{36}\.(pdf|docx|md|txt)$/.test(name))continue;
      if(!(await db.prepare("SELECT 1 FROM meeting_materials WHERE lease=? AND status='processing' AND expires_at>?").get(name.slice(0,36),Date.now()))){
        try {unlinkSync(join(root,name));} catch {/* An expiring Windows handle can be retried. */}
      }
    }
  }));
  return root;
}
export async function parsePrivateMaterial(file:string,cfg:AppConfig,timeoutMs:number):Promise<string>{
  return new Promise((resolve,reject)=>{
    const child=fork(fileURLToPath(new URL('parse-child.ts',import.meta.url)),[file,cfg.ocrEnabled?'1':'0',String(cfg.ocrMaxPages)],{
      env:Object.fromEntries(['SystemRoot','SystemDrive','WINDIR','PATH','TEMP','TMP','TMPDIR','LOCALAPPDATA','HOME','USERPROFILE'].flatMap(key=>
        process.env[key]===undefined?[]:[[key,process.env[key]!]])),
      execArgv:['--max-old-space-size=256','--import','tsx'],stdio:['ignore','ignore','ignore','ipc'],windowsHide:true,
    });
    let data:string|undefined;
    let error='解析进程未正常完成。';
    const timer=setTimeout(()=>{error='解析超时，请缩小文件后重试。';child.kill();},timeoutMs);
    child.once('error',e=>{clearTimeout(timer);reject(e);});
    child.on('message',(msg:unknown)=>{
      if(typeof msg!=='object'||msg===null)return;
      const m=msg as {ok?:boolean;data?:string;error?:string};
      if(m.ok&&typeof m.data==='string'&&Buffer.byteLength(m.data)<=2*1024*1024)data=m.data;
      else error=m.error??'解析结果不完整。';
    });
    child.once('exit',code=>{clearTimeout(timer); if(code===0&&data!==undefined)resolve(data);else reject(new Error(error));});
  });
}
export async function runPrivateMaterialJob(db:Db,cfg:AppConfig,timeoutMs=TIMEOUT):Promise<boolean> {
  const job=(await claim(db));
  if(!job)return false;
  let file:string|undefined;
  try{
    if(!['.pdf','.docx','.md','.txt'].includes(job.ext))throw new Error('不支持的材料格式。');
    file=join((await scratch(db,cfg)),job.token+job.ext);
    writeFileSync(file,job.content,{flag:'wx',mode:0o600});
    const data=await parsePrivateMaterial(file,cfg,Math.min(TIMEOUT,Math.max(1,timeoutMs)));
    (await db.prepare("UPDATE meeting_materials SET blocks_json=?,status='ready',lease=NULL,expires_at=NULL WHERE id=? AND lease=? AND status='processing'").run(data,job.id,job.token));
  }catch(err){
    const reason=err instanceof Error && ['解析超时，请缩小文件后重试。','未能提取正文。','文件超过解析预算。','文件已加密，请提供解密副本。','解析失败，文件可能已损坏。'].includes(err.message)?err.message:'解析未完成，请重试或替换文件。';
    (await db.prepare("UPDATE meeting_materials SET error=?,status='failed',lease=NULL,expires_at=NULL WHERE id=? AND lease=?").run(reason,job.id,job.token));
  }finally{if(file&&existsSync(file))try{unlinkSync(file);}catch{/* Reclaimed on the next sweep. */}}
  return true;
}
export function startPrivateMaterialWorker(db:Db,cfg:AppConfig){
  let stopped=false;
  let running:Promise<void>=Promise.resolve();
  let lastSweep=0;
  let timer:ReturnType<typeof setTimeout>;
  const poll=()=>{
    running=forPendingActors(db,'private-material',async()=>{
      if(Date.now()-lastSweep>60000){(await scratch(db,cfg));lastSweep=Date.now();}
      await runPrivateMaterialJob(db,cfg);
    }).catch(()=>console.error('私有材料解析队列暂时不可用。')).finally(()=>{if(!stopped)timer=setTimeout(poll,1000).unref();});
  };
  timer=setTimeout(poll,0).unref();
  return async()=>{stopped=true;clearTimeout(timer);await running;};
}
