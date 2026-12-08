import {AutoTokenizer,env} from '@huggingface/transformers';
import type {AppConfig} from '../../config.ts';
export type TokenCount=(text:string)=>number;
interface Tokenizer{encode(text:string,options:{add_special_tokens:false}):number[]}
const counters=new Map<string,Promise<TokenCount>>();
export function embeddingTokenCounter(cfg:AppConfig):Promise<TokenCount>{
 const key=cfg.embedModelDir+'|'+cfg.embedModelId;let promise=counters.get(key);
 if(!promise){promise=(async()=>{env.localModelPath=cfg.embedModelDir;env.allowRemoteModels=false;env.allowLocalModels=true;env.cacheDir=cfg.hfHome;const tokenizer=await AutoTokenizer.from_pretrained(cfg.embedModelId) as unknown as Tokenizer;return (text:string)=>tokenizer.encode(text,{add_special_tokens:false}).length;})();counters.set(key,promise);promise.catch(()=>counters.delete(key));}
 return promise;
}
