import {randomBytes,createHmac,timingSafeEqual} from 'node:crypto';
import {Value} from 'typebox/value';
import {AppError,SourceRefV2Schema,RagIntentSchema,CoverageSchema,SourceRangeSchema,type SourceRefV2,type RagIntent,type EvidenceBundle,type EvidenceCoverage,type SourceRange} from '@knowpilot/shared';
import {RunEvidenceBudget,type EvidenceLedgerSnapshot} from './evidence-budget.ts';
import {RAG_PROFILE_VERSION,type RagProfile} from './profile.ts';

export class RagRebaseRequired extends AppError{constructor(){super('permission_denied','资料版本或权限已变化，原任务已保留；请新建提问以使用当前资料，不会自动重放旧任务。',{httpStatus:409});}}
export interface CoverageRequirement{source:SourceRefV2;parseId:string;ranges:SourceRange[];scope:EvidenceCoverage['scope']}
export interface RagRunSnapshot{version:1;profile:RagProfile;profileVersion:string;intent:RagIntent;allowFullDocument:boolean;cursorSecret:string;budget:EvidenceLedgerSnapshot;sources:SourceRefV2[];coverage:EvidenceCoverage|null;requirements?:CoverageRequirement[]}
export type RagEvidenceSnapshot=Omit<EvidenceBundle,'text'|'segments'>&{segments:Omit<EvidenceBundle['segments'][number],'text'>[]};
export interface ReadCursor{version:1;sourceId:string;revision:string;parseId:string;mode:'section'|'document';sectionId:string;nodeIndex:number;offset:number}
export class RagRunState{
 readonly budget:RunEvidenceBudget;
 readonly profile:RagProfile;
 readonly profileVersion:string;
 readonly intent:RagIntent;
 readonly allowFullDocument:boolean;
 private readonly cursorSecret:string;
 private readonly sources=new Map<string,SourceRefV2>();
 private readonly requirements:CoverageRequirement[]=[];
 coverage:EvidenceCoverage|null=null;
 constructor(options:{profile:RagProfile;intent:RagIntent;allowFullDocument?:boolean;snapshot?:RagRunSnapshot}){
  const state=options.snapshot;
  if(state&&(state.version!==1||!['legacy','rag-v2'].includes(state.profile)||!Value.Check(RagIntentSchema,state.intent)||typeof state.profileVersion!=='string'||typeof state.allowFullDocument!=='boolean'||!/^[a-f0-9]{64}$/u.test(state.cursorSecret)||!Array.isArray(state.sources)||state.sources.length>2048||!state.sources.every(s=>Value.Check(SourceRefV2Schema,s))||state.coverage!==null&&!Value.Check(CoverageSchema,state.coverage)||state.requirements!==undefined&&(!Array.isArray(state.requirements)||state.requirements.length>2048||!state.requirements.every(r=>Value.Check(SourceRefV2Schema,r.source)&&typeof r.parseId==='string'&&r.parseId.length<=200&&Array.isArray(r.ranges)&&r.ranges.length<=50000&&r.ranges.every(v=>Value.Check(SourceRangeSchema,v))))))throw Error('Invalid RAG run checkpoint');
  this.profile=state?.profile??options.profile;this.profileVersion=state?.profileVersion??(this.profile==='rag-v2'?RAG_PROFILE_VERSION:'legacy');
  if(this.profile==='rag-v2'&&this.profileVersion!==RAG_PROFILE_VERSION)throw new RagRebaseRequired();
  this.intent=state?.intent??options.intent;this.allowFullDocument=state?.allowFullDocument??options.allowFullDocument??false;this.cursorSecret=state?.cursorSecret??randomBytes(32).toString('hex');
  this.budget=new RunEvidenceBudget(24000,state?.budget);this.coverage=state?.coverage??null;for(const source of state?.sources??[])this.bind(source);this.requirements.push(...state?.requirements??[]);
 }
 bind(source:SourceRefV2){
  if(!Value.Check(SourceRefV2Schema,source))throw Error('Invalid bound RAG source');
  const key=source.workspaceId+':'+source.sourceId,old=this.sources.get(key);
  if(old&&(old.revision!==source.revision||old.contentHash!==source.contentHash))throw new RagRebaseRequired();
  this.sources.set(key,source);
 }
 capture(coverage:EvidenceCoverage,requirements:readonly CoverageRequirement[]=[]){
  if(this.intent==='fact'||this.intent==='records'){this.coverage=coverage;return;}
  for(const required of requirements){const old=this.requirements.find(r=>r.source.sourceId===required.source.sourceId&&r.parseId===required.parseId);if(!old)this.requirements.push(structuredClone(required));else for(const range of required.ranges)if(!old.ranges.some(r=>r.nodeId===range.nodeId&&r.start===range.start&&r.end===range.end))old.ranges.push(range);}
  const missing:string[]=[];
  for(const required of this.requirements)for(const range of required.ranges){const s=required.source,key=[s.workspaceId,s.sourceId,s.revision,s.contentHash,required.parseId,range.nodeId].join(':');if(!this.budget.covers(key,range))missing.push(`${s.sourceId}/${range.nodeId}:${range.start}-${range.end}`);}
  if(this.intent==='comparison'&&this.sources.size<2)missing.push('尚未读取至少两份比较资料');
  missing.push(...coverage.missing.filter(m=>!this.requirements.some(r=>r.ranges.some(range=>m.includes(range.nodeId)))));
  if(this.intent==='exhaustive')missing.push('穷尽性问题的完整资料集合尚未经人工确认，不能由检索结果推定已覆盖全部');
  this.coverage={...coverage,state:missing.length?'partial':'complete',missing};
 }
 snapshot():RagRunSnapshot{return {version:1,profile:this.profile,profileVersion:this.profileVersion,intent:this.intent,allowFullDocument:this.allowFullDocument,cursorSecret:this.cursorSecret,budget:this.budget.snapshot(),sources:[...this.sources.values()],coverage:this.coverage,requirements:this.requirements};}
 cursor(value:ReadCursor){const text=Buffer.from(JSON.stringify(value)).toString('base64url'),signature=createHmac('sha256',this.cursorSecret).update(text).digest('base64url');return text+'.'+signature;}
 readCursor(value:string):ReadCursor{
  if(value.length>4096)throw new AppError('invalid_argument','续读位置无效。');const [text,signature,...rest]=value.split('.');if(!text||!signature||rest.length)throw new AppError('invalid_argument','续读位置无效。');
  const expected=createHmac('sha256',this.cursorSecret).update(text).digest(),actual=Buffer.from(signature,'base64url');if(expected.length!==actual.length||!timingSafeEqual(expected,actual))throw new AppError('invalid_argument','续读位置不属于当前任务。');
  const cursor=JSON.parse(Buffer.from(text,'base64url').toString('utf8')) as ReadCursor;
  if(cursor.version!==1||!['section','document'].includes(cursor.mode)||!Number.isInteger(cursor.nodeIndex)||cursor.nodeIndex<0||!Number.isInteger(cursor.offset)||cursor.offset<0||typeof cursor.sourceId!=='string'||typeof cursor.revision!=='string'||typeof cursor.parseId!=='string'||typeof cursor.sectionId!=='string')throw new AppError('invalid_argument','续读位置无效。');
  return cursor;
 }
}
export const snapshotBundle=(bundle:EvidenceBundle):RagEvidenceSnapshot=>{const {text:_text,segments,...rest}=bundle;return {...rest,reference:{...rest.reference,quote:''},segments:segments.map(({text:_value,...segment})=>segment)};};
