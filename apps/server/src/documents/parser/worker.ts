import {spawn,type ChildProcessWithoutNullStreams} from 'node:child_process';
import {createReadStream,createWriteStream,existsSync} from 'node:fs';
import {mkdir,readFile,writeFile,stat,rm} from 'node:fs/promises';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {freemem} from 'node:os';
import {createHash} from 'node:crypto';
import {AppError} from '@knowpilot/shared';
import type {AppConfig} from '../../config.ts';

export type ParseProfile='paper-v1'|'regulation-v1'|'general-v1';
export interface ParserEvent {state:string;code?:string;rssBytes?:number}
export class ParserFailure extends AppError{
 constructor(readonly reason:string,message:string){super('upstream_unavailable',message);}
}
export const PARSER_VERSION='2.156.0';
export function parserResourceState(availableBytes=freemem()):'ready'|'resource_wait'{return availableBytes>=4*1024**3?'ready':'resource_wait';}
export function parserPaths(cfg:AppConfig){return {python:process.env['RAG_PARSER_PYTHON']??'E:/tool/venvs/knowpilot-docling-2.156.0/Scripts/python.exe',modelRoot:process.env['RAG_PARSER_MODEL_ROOT']??'E:/tool/models/docling/2.156.0',worker:join(cfg.repoRoot,'services/document-parser/worker.py')};}
async function sha(path:string){const h=createHash('sha256');for await(const data of createReadStream(path))h.update(data);return h.digest('hex');}
let verifiedModels:{manifest:string;signature:string}|undefined;
export async function verifyParserModels(cfg:AppConfig){
 const paths=parserPaths(cfg),text=await readFile(join(paths.modelRoot,'model-manifest.json'),'utf8');
 const pinned=await readFile(join(cfg.repoRoot,'services/document-parser/models.lock.json'),'utf8');
 if(text!==pinned)throw new ParserFailure('parser_model_missing','解析模型清单与锁文件不一致。');
 const data=JSON.parse(text) as {files:{path:string;bytes:number;sha256:string}[]};
 if(!Array.isArray(data.files)||!data.files.length)throw new ParserFailure('parser_model_missing','解析模型清单为空。');
 const signature=[];
 for(const file of data.files){const path=resolve(paths.modelRoot,file.path),rel=relative(resolve(paths.modelRoot),path);if(rel.startsWith('..')||isAbsolute(rel))throw Error('Invalid pinned model path');const info=await stat(path);if(info.size!==file.bytes)throw new ParserFailure('parser_model_missing','解析模型文件大小不符。');signature.push([file.path,info.size,info.mtimeMs]);}
 const manifest=createHash('sha256').update(text).digest('hex'),key=JSON.stringify(signature);
 if(verifiedModels?.manifest===manifest&&verifiedModels.signature===key)return manifest;
 for(const file of data.files)if(await sha(join(paths.modelRoot,file.path))!==file.sha256)throw new ParserFailure('parser_model_missing','解析模型文件校验失败。');
 verifiedModels={manifest,signature:key};return manifest;
}
let parserQueue:Promise<unknown>=Promise.resolve();
let active:ChildProcessWithoutNullStreams|undefined;
export function parseWithWorker(cfg:AppConfig,input:{requestId:string;workDir:string;input:string;profile:ParseProfile;language:'ch'|'en';originalSha256:string;signal?:AbortSignal;onEvent?:(event:ParserEvent)=>void}):Promise<{raw:unknown;meta:WorkerMeta;modelManifestHash:string}>{
 const run=parserQueue.then(()=>runWorker(cfg,input));parserQueue=run.then(()=>{},()=>{});return run;
}
export interface WorkerMeta{version:1;requestId:string;status:string;pages:{pageIndex:number;width:number;height:number;rotation:0|90|180|270;status:'complete'|'failed'|'unreadable'}[];ocrPages:number[];lowConfidencePages?:number[];warnings:string[];errors:unknown[];rawSha256:string;durationMs:number}
async function runWorker(cfg:AppConfig,input:Parameters<typeof parseWithWorker>[1]){
 if(input.signal?.aborted)throw new ParserFailure('cancelled','已取消解析。');
 if(parserResourceState()==='resource_wait'){input.onEvent?.({state:'resource_wait'});throw new ParserFailure('resource_wait','可用内存不足4GiB，正在等待解析资源。');}
 const root=resolve(cfg.repoRoot,'tmp'),work=resolve(input.workDir),rel=relative(root,work);
 if(rel.startsWith('..')||isAbsolute(rel)||!rel)throw Error('Parser job must be under tmp');
 const sourceRel=relative(work,resolve(input.input));if(sourceRel.startsWith('..')||isAbsolute(sourceRel))throw Error('Parser input must be inside owned job');
 const paths=parserPaths(cfg);if(!existsSync(paths.python)||!existsSync(paths.worker))throw new ParserFailure('parser_model_missing','本地解析环境未就绪。');
 const modelManifestHash=await verifyParserModels(cfg);await mkdir(work,{recursive:true});await rm(join(work,'cancel.request'),{force:true});
 const environment:NodeJS.ProcessEnv={};
 for(const key of ['SystemRoot','WINDIR','PATH'])if(process.env[key])environment[key]=process.env[key];
 Object.assign(environment,{TEMP:work,TMP:work,TMPDIR:work,HF_HOME:'E:/tool/cache/knowpilot-docling/huggingface',TORCH_HOME:'E:/tool/cache/knowpilot-docling/torch',HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',PYTHONIOENCODING:'utf-8',OMP_NUM_THREADS:'2',DOCLING_SECURITY_REFUSE_UNPINNED_REMOTE_CODE:'1'});
 const child=spawn(paths.python,['-u',paths.worker],{cwd:work,env:environment,windowsHide:true,stdio:['pipe','pipe','pipe']});active=child;
 const log=createWriteStream(join(work,'worker.log'),{flags:'a'});child.stderr.pipe(log);
 let reason:string|undefined,complete=false,buffer='',protocolBytes=0,killTimer:ReturnType<typeof setTimeout>|undefined;
 const requestCancel=()=>{
  if(active!==child||child.exitCode!==null)return;reason='cancelled';void writeFile(join(work,'cancel.request'),JSON.stringify({cancel:input.requestId})).catch(()=>{if(active===child&&child.exitCode===null)child.kill();});
  killTimer=setTimeout(()=>{if(active===child&&child.exitCode===null)child.kill();},5000).unref();
 };
 const abort=()=>requestCancel();input.signal?.addEventListener('abort',abort,{once:true});
 const timer=setTimeout(()=>{reason='parse_timeout';if(active===child&&child.exitCode===null)child.kill();},605000).unref();
 child.stdout.on('data',(bytes:Buffer)=>{
  protocolBytes+=bytes.length;if(protocolBytes>1024*1024){reason='invalid_worker_protocol';child.kill();return;}
  buffer+=bytes.toString('utf8');let end:number;
  while((end=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,end);buffer=buffer.slice(end+1);try{
   const event=JSON.parse(line) as Record<string,unknown>;
   if(event['version']!==1||typeof event['state']!=='string'||event['requestId']!==undefined&&event['requestId']!==input.requestId)throw Error('Invalid parser event');
   if(event['state']==='error')reason=typeof event['code']==='string'?event['code']:'parse_failed';
   if(event['state']==='complete')complete=true;
   input.onEvent?.({state:event['state'],...(typeof event['code']==='string'?{code:event['code']}:{}),...(typeof event['rssBytes']==='number'?{rssBytes:event['rssBytes']}: {})});
  }catch{reason='invalid_worker_protocol';child.kill();}}
 });
 try{
  const exit=new Promise<number|null>((resolveExit,reject)=>{child.once('error',reject);child.once('close',resolveExit);});
  child.stdin.end(JSON.stringify({requestId:input.requestId,workDir:work,input:resolve(input.input),modelRoot:resolve(paths.modelRoot),profile:input.profile,language:input.language,originalSha256:input.originalSha256})+'\n');
  if(input.signal?.aborted)requestCancel();
  const code=await exit;if(code!==0||reason||!complete)throw new ParserFailure(reason??'parse_failed',reason==='cancelled'?'已取消解析。':'本地解析未完成，请查看任务详情后重试。');
  const rawPath=join(work,'docling.json');if((await stat(rawPath)).size>100*1024**2)throw new ParserFailure('artifact_too_large','解析结构超过100MiB上限，请分批处理。');
  const rawText=await readFile(rawPath,'utf8'),meta=JSON.parse(await readFile(join(work,'result.json'),'utf8')) as WorkerMeta;
  if(meta.version!==1||meta.requestId!==input.requestId||meta.rawSha256!==createHash('sha256').update(rawText).digest('hex')||!Array.isArray(meta.pages)||!Array.isArray(meta.errors))throw new ParserFailure('invalid_worker_protocol','解析制品校验失败。');
  await writeFile(join(work,'receipt.json'),JSON.stringify({requestId:input.requestId,pid:child.pid,modelManifestHash,state:'complete'}));
  return {raw:JSON.parse(rawText) as unknown,meta,modelManifestHash};
 }finally{clearTimeout(timer);if(killTimer)clearTimeout(killTimer);input.signal?.removeEventListener('abort',abort);if(active===child)active=undefined;log.end();}
}
