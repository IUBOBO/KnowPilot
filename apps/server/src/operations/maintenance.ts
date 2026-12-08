import {existsSync} from 'node:fs';
import {readFile,mkdir,writeFile,rename,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import type {PgDatabase} from '../db/pg-database.ts';
export const checkpointRequest=(root:string)=>join(root,'tmp/operations/checkpoint-request.json');
export const checkpointReady=(root:string)=>join(root,'tmp/operations/checkpoint-ready.json');
export const maintenanceRequested=(root:string)=>existsSync(checkpointRequest(root));
type State={activeRequests:number;phase:'running'|'draining'|'ready'|'failed';checkpointId:string|null};
const states=new Map<string,State>();
export function maintenanceState(root:string):State{let state=states.get(root);if(!state){state={activeRequests:0,phase:'running',checkpointId:null};states.set(root,state);}return state;}
const sleep=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
/** Files are local operator signals. No public endpoint can freeze the service. */
export function watchCheckpoint(root:string,db:PgDatabase|undefined,drain:()=>Promise<void>,resume:()=>Promise<void>){
 const state=maintenanceState(root);let stopped=false,active:Promise<void>|undefined,timer:ReturnType<typeof setTimeout>;
 const tick=async()=>{try{
  if(maintenanceRequested(root)&&state.phase==='running'){
   const request=JSON.parse(await readFile(checkpointRequest(root),'utf8')) as {id:string};if(!/^[a-f0-9-]{36}$/.test(request.id))throw new Error('Invalid checkpoint identifier');
   state.phase='draining';state.checkpointId=request.id;await drain();
   while(state.activeRequests||db&&(db.postgres.pool.waitingCount||db.postgres.pool.idleCount<db.postgres.pool.totalCount))await sleep(50);
   const live=JSON.parse(await readFile(checkpointRequest(root),'utf8')) as {id:string};if(live.id!==request.id)throw new Error('Checkpoint request changed during drain');
   state.phase='ready';await mkdir(join(root,'tmp/operations'),{recursive:true});
   const tmp=join(root,'tmp/operations/checkpoint-ready.next.json');await writeFile(tmp,JSON.stringify({version:1,id:request.id,pid:process.pid,readyAt:new Date().toISOString(),activeRequests:0}));await rename(tmp,checkpointReady(root));
  }else if(!maintenanceRequested(root)&&state.phase!=='running'){
   try{await unlink(checkpointReady(root));}catch(e){if(!(e&&typeof e==='object'&&'code' in e&&e.code==='ENOENT'))throw e;}
   await resume();state.phase='running';state.checkpointId=null;
  }
 }catch{state.phase='failed';console.error('协调检查点未完成；未产生可用的联合备份回执。');}
 finally{if(!stopped)timer=setTimeout(()=>{active=tick();},500).unref();}};
 active=tick();return async()=>{stopped=true;clearTimeout(timer);await active;};
}
