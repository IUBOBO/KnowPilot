import type {SourceRange} from '@knowpilot/shared';

/** UTF-8 byte upper estimate, separate from provider usage and request preflight. */
export const estimateEvidenceTokens=(text:string)=>Buffer.byteLength(text,'utf8');
export interface EvidenceLedgerSnapshot{version:1;usedTokens:number;countType:'estimated';ranges:{key:string;start:number;end:number;bundleId:string}[];fields:{key:string;bundleId:string}[]}
export class RunEvidenceBudget{
 private used=0;
 private readonly ranges=new Map<string,{start:number;end:number;bundleId:string}[]>();
 private readonly fields=new Map<string,string>();
 constructor(readonly maxTokens=24000,snapshot?:EvidenceLedgerSnapshot){
  if(snapshot){if(snapshot.version!==1||snapshot.countType!=='estimated'||!Number.isInteger(snapshot.usedTokens)||snapshot.usedTokens<0||snapshot.usedTokens>maxTokens)throw Error('Invalid evidence ledger checkpoint');this.used=snapshot.usedTokens;
   if(!Array.isArray(snapshot.ranges)||snapshot.ranges.length>50000||!Array.isArray(snapshot.fields)||snapshot.fields.length>10000)throw Error('Invalid evidence ledger size');
   for(const r of snapshot.ranges){if(typeof r.key!=='string'||!r.key||!Number.isSafeInteger(r.start)||!Number.isSafeInteger(r.end)||r.start<0||r.end<r.start||typeof r.bundleId!=='string'||!r.bundleId)throw Error('Invalid evidence range checkpoint');const list=this.ranges.get(r.key)??[];list.push({start:r.start,end:r.end,bundleId:r.bundleId});this.ranges.set(r.key,list);}for(const field of snapshot.fields){if(typeof field.key!=='string'||typeof field.bundleId!=='string')throw Error('Invalid evidence field checkpoint');this.fields.set(field.key,field.bundleId);}
  }
 }
 get remaining(){return Math.max(0,this.maxTokens-this.used);}
 get usedTokens(){return this.used;}
 uncovered(key:string,range:SourceRange):{ranges:SourceRange[];reused:{range:SourceRange;bundleId:string}[]}{
  let ranges=[{...range}];const reused:{range:SourceRange;bundleId:string}[]=[];
  for(const old of this.ranges.get(key)??[]){const next:SourceRange[]=[];for(const r of ranges){const start=Math.max(r.start,old.start),end=Math.min(r.end,old.end);if(end<=start){next.push(r);continue;}reused.push({range:{...r,start,end},bundleId:old.bundleId});if(r.start<start)next.push({...r,end:start});if(r.end>end)next.push({...r,start:end});}ranges=next;}
  return {ranges,reused};
 }
 covers(key:string,range:SourceRange){return this.uncovered(key,range).ranges.length===0;}
 remember(key:string,range:SourceRange,bundleId:string,text:string):number{
  const tokens=estimateEvidenceTokens(text);if(tokens>this.remaining)throw Error('Evidence run token budget exceeded');this.used+=tokens;
  const list=this.ranges.get(key)??[];list.push({start:range.start,end:range.end,bundleId});this.ranges.set(key,list);return tokens;
 }
 fieldBundle(key:string){return this.fields.get(key);}
 rememberField(key:string,bundleId:string,text:string):number{if(this.fields.has(key))return 0;const tokens=estimateEvidenceTokens(text);if(tokens>this.remaining)throw Error('Evidence run token budget exceeded');this.used+=tokens;this.fields.set(key,bundleId);return tokens;}
 snapshot():EvidenceLedgerSnapshot{return {version:1,usedTokens:this.used,countType:'estimated',ranges:[...this.ranges].flatMap(([key,values])=>values.map(r=>({key,...r}))),fields:[...this.fields].map(([key,bundleId])=>({key,bundleId}))};}
}
