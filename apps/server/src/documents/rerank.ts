import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {freemem} from 'node:os';
import {AutoModelForSequenceClassification,AutoTokenizer,env} from '@huggingface/transformers';
import {validUtf16Boundary,searchTerms} from '@knowpilot/shared';
import {EMBED_ONNX_FILE,type AppConfig} from '../config.ts';

const BATCH_SIZE=8,MAX_LENGTH=512;
export class RerankUnavailableError extends Error{
 constructor(message:string,readonly reason='inference_failed'){super(message);}
}
interface Tokenizer{
 (texts:string[],options:{text_pair:string[];padding:true;truncation:false;max_length:number}):Promise<Record<string,unknown>>;
 encode(text:string,options:{add_special_tokens?:boolean;text_pair?:string}):number[];
}
interface Model{(inputs:Record<string,unknown>):Promise<{logits:{tolist():number[][]}}>}
interface Reranker{tokenizer:Tokenizer;model:Model}
export interface RerankPassage{id:string;title:string;sectionPath?:readonly string[];body:string}
export interface RerankWindow{unitId:string;start:number;end:number;pairTokens:number;truncated:boolean}
let rerankerPromise:Promise<Reranker>|null=null,loadedKey:string|null=null,queue:Promise<unknown>=Promise.resolve();
let activeJobs=0,queuedJobs=0,peakActiveJobs=0;
export const rerankRuntimeStats=()=>({active:activeJobs,queued:queuedJobs,peakActive:peakActiveJobs});
export const rerankModelKey=(cfg:AppConfig)=>`${cfg.rerankModelId}-${cfg.rerankDtype}`;
export const rerankOnnxPath=(cfg:AppConfig)=>join(cfg.embedModelDir,cfg.rerankModelId,'onnx',`${EMBED_ONNX_FILE[cfg.rerankDtype]}.onnx`);
export const isRerankModelReady=(cfg:AppConfig)=>existsSync(rerankOnnxPath(cfg));
async function getReranker(cfg:AppConfig):Promise<Reranker>{
 const key=cfg.embedModelDir+'|'+rerankModelKey(cfg);if(loadedKey!==key){rerankerPromise=null;loadedKey=key;}
 if(!rerankerPromise){
  if(!isRerankModelReady(cfg))throw new RerankUnavailableError('本地重排模型未就绪。','model_missing');
  if(freemem()<1536*1024**2)throw new RerankUnavailableError('可用内存不足，使用融合排序。','resource_low');
  env.localModelPath=cfg.embedModelDir;env.allowRemoteModels=false;env.allowLocalModels=true;env.cacheDir=cfg.hfHome;
  rerankerPromise=(async()=>({tokenizer:await AutoTokenizer.from_pretrained(cfg.rerankModelId) as unknown as Tokenizer,model:await AutoModelForSequenceClassification.from_pretrained(cfg.rerankModelId,{dtype:cfg.rerankDtype,session_options:{intraOpNumThreads:2,interOpNumThreads:1}}) as unknown as Model}))();
  rerankerPromise.catch(()=>{rerankerPromise=null;loadedKey=null;});
 }
 return rerankerPromise;
}
export function boundedTokenPrefix(text:string,max:number,count:(text:string)=>number):string{
 if(count(text)<=max)return text;let low=0,high=text.length,best=0;
 while(low<=high){const pivot=Math.floor((low+high)/2);let end=pivot;if(!validUtf16Boundary(text,end))end--;if(count(text.slice(0,end))<=max){best=Math.max(best,end);low=pivot+1;}else high=pivot-1;}
 return text.slice(0,best);
}
function scoringWindow(tokenizer:Tokenizer,query:string,p:RerankPassage){
 const count=(text:string)=>tokenizer.encode(text,{add_special_tokens:false}).length;
 const q=boundedTokenPrefix(query,96,count),metadata=boundedTokenPrefix([p.title,...p.sectionPath??[]].join(' / '),32,count);
 const terms=searchTerms(query).filter(t=>t.length>1),positions=terms.map(t=>p.body.toLowerCase().indexOf(t.toLowerCase())).filter(n=>n>=0);
 let start=positions.length?Math.max(0,Math.min(...positions)-120):0;
 if(!validUtf16Boundary(p.body,start))start--;
 const pairCount=(body:string)=>tokenizer.encode(q,{text_pair:metadata+'\n'+body,add_special_tokens:true}).length;
 const body=boundedTokenPrefix(p.body.slice(start),MAX_LENGTH,pairCount),end=start+body.length;
 if(!body&&p.body)throw new RerankUnavailableError('重排输入无法放入模型窗口。','pair_too_large');
 const pairTokens=pairCount(body);if(pairTokens>MAX_LENGTH)throw new RerankUnavailableError('重排输入超长。','pair_too_large');
 return {query:q,passage:metadata+'\n'+body,window:{unitId:p.id,start,end,pairTokens,truncated:start>0||end<p.body.length}};
}
async function infer(cfg:AppConfig,query:string,passages:readonly RerankPassage[],stopped:()=>boolean){
 const {tokenizer,model}=await getReranker(cfg),scores:number[]=[],windows:RerankWindow[]=[];
 for(let offset=0;offset<passages.length;offset+=BATCH_SIZE){
  if(stopped())throw new RerankUnavailableError('已停止等待重排。','cancelled');
  const batch=passages.slice(offset,offset+BATCH_SIZE).map(p=>scoringWindow(tokenizer,query,p));windows.push(...batch.map(p=>p.window));
  const inputs=await tokenizer(batch.map(p=>p.query),{text_pair:batch.map(p=>p.passage),padding:true,truncation:false,max_length:MAX_LENGTH});
  const output=await model(inputs);
  for(const row of output.logits.tolist()){const score=Array.isArray(row)?row[0]:row;if(typeof score!=='number'||!Number.isFinite(score))throw new RerankUnavailableError('重排返回了无效分数。');scores.push(score);}
 }
 if(scores.length!==passages.length)throw new RerankUnavailableError('重排返回条数不一致。');
 return {scores,windows};
}
export function scoreRagPassagesQueued(cfg:AppConfig,query:string,passages:readonly RerankPassage[],options:{timeoutMs?:number;signal?:AbortSignal}={}):Promise<{scores:number[];windows:RerankWindow[]}>{
 if(!passages.length)return Promise.resolve({scores:[],windows:[]});
 let stopped=options.signal?.aborted??false;
 queuedJobs++;
 const work=queue.then(async()=>{queuedJobs--;if(stopped)throw new RerankUnavailableError('已停止等待重排。','cancelled');activeJobs++;peakActiveJobs=Math.max(peakActiveJobs,activeJobs);try{return await infer(cfg,query,passages,()=>stopped);}finally{activeJobs--;}});
 // Hold inference until it actually ends, even when its caller has timed out.
 queue=work.then(()=>{},()=>{});
 return new Promise((resolve,reject)=>{
  const fail=(reason:string)=>{stopped=true;reject(new RerankUnavailableError(reason==='cancelled'?'已取消重排。':'重排等待超时，使用融合排序。',reason));};
  const timer=setTimeout(()=>fail('timeout'),options.timeoutMs??cfg.rerankTimeoutMs);
  const abort=()=>fail('cancelled');options.signal?.addEventListener('abort',abort,{once:true});
  const finish=()=>{clearTimeout(timer);options.signal?.removeEventListener('abort',abort);};
  work.then(result=>{finish();resolve(result);},error=>{finish();reject(error instanceof RerankUnavailableError?error:new RerankUnavailableError('本地重排失败。'));});
  if(options.signal?.aborted)abort();
 });
}
export async function scorePassagesQueued(cfg:AppConfig,query:string,passages:readonly string[],options:{timeoutMs?:number;signal?:AbortSignal}={}):Promise<number[]>{return (await scoreRagPassagesQueued(cfg,query,passages.map((body,i)=>({id:String(i),title:'',body})),options)).scores;}
export const scorePassages=scorePassagesQueued;
