import {readFile,mkdir,writeFile,rename,rm} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import type {AppConfig} from '../../config.ts';
import {acquireWriter} from '../../research/writer-lock.ts';
type Credentials={appId:string;secret:string};
const location=(cfg:AppConfig)=>join(cfg.repoRoot,'data/services/qq-secrets.json');
async function all(cfg:AppConfig):Promise<Record<string,Credentials>>{try{return JSON.parse(await readFile(location(cfg),'utf8')) as Record<string,Credentials>;}catch(e){if(e&&typeof e==='object'&&'code' in e&&e.code==='ENOENT')return {};throw e;}}
export async function qqCredentials(cfg:AppConfig,id:string):Promise<Credentials|undefined>{return (await all(cfg))[id];}
export async function storeQqCredentials(cfg:AppConfig,id:string,credentials:Credentials):Promise<void>{
 const path = location(cfg);
 await mkdir(dirname(path), {recursive:true});
 const release = await acquireWriter(path);
 try {
  const entries = await all(cfg);
  entries[id] = credentials;
  // Atomic replacement also works when data and tmp are separate volumes.
  const pending = path + '.' + randomUUID() + '.pending';
  try {
   await writeFile(pending, JSON.stringify(entries), {mode:0o600, flag:'wx'});
   await rename(pending, path);
  } finally {
   await rm(pending, {force:true});
  }
 } finally {
  await release();
 }
}
export class QqTransport{
 private tokens=new Map<string,{value:string;until:number}>();
 constructor(private readonly request:typeof fetch=fetch){}
 async send(credentials:Credentials,audience:'private'|'group',target:string,messageId:string,content:string,validate:()=>Promise<void>):Promise<{status:'sent'|'failed'|'unknown';messageId?:string;errorCode?:string}>{
  let token=this.tokens.get(credentials.appId);
  if(!token||token.until<Date.now()){
   await validate();
   const response=await this.request('https://api.bot.qq.com/app/getAppAccessToken',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({appId:credentials.appId,clientSecret:credentials.secret}),redirect:'error',signal:AbortSignal.timeout(10000)});
   if(!response.ok)return {status:'failed',errorCode:'token_unavailable'};
   const payload=await response.json() as {access_token?:unknown;expires_in?:unknown};
   if(typeof payload.access_token!=='string'||!Number.isFinite(Number(payload.expires_in)))return {status:'failed',errorCode:'token_invalid'};
   token={value:payload.access_token,until:Date.now()+Math.max(0,Number(payload.expires_in)-60)*1000};this.tokens.set(credentials.appId,token);
  }
  await validate();
  try{
   const response=await this.request('https://api.bot.qq.com/v2/'+(audience==='private'?'users/':'groups/')+encodeURIComponent(target)+'/messages',{method:'POST',headers:{'content-type':'application/json',Authorization:'QQBot '+token.value,'X-Union-Appid':credentials.appId},body:JSON.stringify({msg_type:0,content,msg_id:messageId,msg_seq:1}),redirect:'error',signal:AbortSignal.timeout(10000)});
   if(response.status>=500)return {status:'unknown',errorCode:'platform_server_error'};
   if(!response.ok)return {status:'failed',errorCode:'platform_rejected_'+response.status};
   const payload=await response.json() as {id?:unknown};return typeof payload.id==='string'?{status:'sent',messageId:payload.id}:{status:'unknown',errorCode:'receipt_missing'};
  }catch{return {status:'unknown',errorCode:'send_result_unknown'};}
 }
}
