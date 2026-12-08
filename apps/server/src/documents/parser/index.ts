import {createHash,randomUUID} from 'node:crypto';
import {readFile,writeFile,mkdir,copyFile,stat} from 'node:fs/promises';
import {join,extname,resolve} from 'node:path';
import {unified} from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import {Value} from 'typebox/value';
import {AppError,PlatformIdSchema,validateDocumentIR,type DocumentIR,type DocumentNode,type DocumentSpan} from '@knowpilot/shared';
import type {AppConfig} from '../../config.ts';
import {parseWithWorker,type ParseProfile,type ParserEvent} from './worker.ts';
import {normalizeDocling,linkRequiredContext,renderCanonicalTable} from '../structure/normalize.ts';
import {documentPathKey} from '../structure/path-key.ts';
import {OCR_CALIBRATION_VERSION} from '../structure/ocr-calibration.ts';
import {officePdf} from '../office-preview.ts';

export interface ParseDocumentInput{path:string;sourceId:string;workspaceId:string;parseId?:string;profile?:ParseProfile;language?:'ch'|'en';signal?:AbortSignal;onEvent?:(event:ParserEvent)=>void}
export const artifactHash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export async function parseCanonicalDocument(cfg:AppConfig,input:ParseDocumentInput):Promise<{ir:DocumentIR;workDir:string;rawPath?:string}>{
 const extension=extname(input.path).toLowerCase(),format=extension.slice(1);
 const renderForParsing=format==='doc'||format==='ppt'||format==='pptx';
 if(!renderForParsing&&!['pdf','docx','md','txt'].includes(format))throw new AppError('invalid_argument','支持 PDF、Word、PowerPoint、Markdown 和 TXT。');
 if((await stat(input.path)).size>50*1024**2)throw new AppError('invalid_argument','单文件不能超过50MiB。');
 if(input.signal?.aborted)throw new AppError('invalid_argument','已取消解析。');
 for(const id of [input.sourceId,input.workspaceId,input.parseId??'valid'])if(!Value.Check(PlatformIdSchema,id))throw new AppError('invalid_argument','文档或解析标识无效。');
 const parseId=input.parseId??randomUUID(),workDir=resolve(cfg.repoRoot,'tmp/parser-jobs',documentPathKey(parseId));
 await mkdir(workDir,{recursive:true});const bytes=await readFile(input.path),originalSha256=createHash('sha256').update(bytes).digest('hex'),profile=input.profile??'general-v1';
 const configHash=artifactHash({parser:'2.156.0',normalizer:'ir-v1.2',ocrCalibration:OCR_CALIBRATION_VERSION,profile,language:input.language??'ch',ocr:'onnxruntime-small',ocrRouting:'pdf-aware-regions',lineClassifier:false,regionOrientationRetry:true,ocrConfidenceFloor:.8,tables:'accurate-cell-matching',formula:profile==='paper-v1',remote:false});
 if(format==='pdf'||format==='docx'||renderForParsing){
  const path=join(workDir,renderForParsing?'preview.pdf':'original'+extension);
  const parserInput=renderForParsing?await officePdf(bytes,extension,cfg.repoRoot):input.path;
  await copyFile(parserInput,path);
  const workerInputSha=renderForParsing?createHash('sha256').update(await readFile(path)).digest('hex'):originalSha256;
  const parsed=await parseWithWorker(cfg,{requestId:parseId,workDir,input:path,profile,language:input.language??'ch',originalSha256:workerInputSha,...(input.signal?{signal:input.signal}:{}),...(input.onEvent?{onEvent:input.onEvent}:{})});
  input.onEvent?.({state:'normalizing'});
  const ir=normalizeDocling(parsed.raw,parsed.meta,{parseId,sourceId:input.sourceId,workspaceId:input.workspaceId,originalSha256,format:renderForParsing?'pdf':format,profile,configHash,modelManifestHash:parsed.modelManifestHash});
  if(renderForParsing){
   ir.format=format; ir.previewPdfSha256=workerInputSha;
   validateDocumentIR(ir);
  }
  await writeFile(join(workDir,'ir.json'),JSON.stringify(ir));return {ir,workDir,rawPath:join(workDir,'docling.json')};
 }
 const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes),nodes:DocumentNode[]=[],spans:DocumentSpan[]=[];
 type Block={kind:DocumentNode['kind'];start:number;end:number;depth:number;table?:NonNullable<DocumentNode['table']>};
 const inlineText=(node:{value?:string;children?:readonly unknown[]}):string=>typeof node.value==='string'?node.value:(node.children??[]).map(child=>inlineText(child as typeof node)).join('');
 const blocks:Block[]=format==='md'?unified().use(remarkParse).use(remarkGfm).parse(text).children.map(n=>({kind:n.type==='heading'?'heading':n.type==='table'?'table':n.type==='list'?'list':n.type==='code'?'code':'body',start:n.position?.start.offset??0,end:n.position?.end.offset??text.length,depth:n.type==='heading'?n.depth:0,...(n.type==='table'?{table:{rows:n.children.length,columns:Math.max(...n.children.map(row=>row.children.length)),headerRows:[0],cells:n.children.flatMap((row,r)=>row.children.map((cell,c)=>({row:r,column:c,rowSpan:1,columnSpan:1,text:inlineText(cell),isHeader:r===0,spanIds:[]})))}}:{})}))
  :[...text.matchAll(/\S[\s\S]*?(?=\r?\n\s*\r?\n|$)/gu)].map(m=>({kind:'body',start:m.index,end:m.index+m[0].length,depth:0}));
 const headings:{id:string;text:string;depth:number}[]=[];
 for(const block of blocks){const body=block.table?renderCanonicalTable(block.table):text.slice(block.start,block.end);if(!body.trim())continue;const id='n-'+artifactHash([parseId,block.start,block.end]).slice(0,24),spanId=id+'-s0';
  if(block.kind==='heading')while(headings.at(-1)&&headings.at(-1)!.depth>=block.depth)headings.pop();
  nodes.push({id,parentId:headings.at(-1)?.id??null,order:nodes.length,kind:block.kind,text:body,sectionPath:headings.map(h=>h.text),spanIds:[spanId],links:[],...(block.table?{table:block.table}:{})});
  spans.push({id:spanId,nodeId:id,start:0,end:body.length,pageIndex:null,box:null,precision:'unmapped'});
  if(block.kind==='heading')headings.push({id,text:body.replace(/^#+\s*/u,''),depth:block.depth});
 }
 linkRequiredContext(nodes);
 const ir:DocumentIR={version:1,parseId,sourceId:input.sourceId,workspaceId:input.workspaceId,originalSha256,format:format as 'md'|'txt',normalizerVersion:'ir-v1',parser:{engine:format==='md'?'markdown_ast':'text',version:format==='md'?'unified11.0.5-remark11.0.0-gfm4.0.1':'paragraph-v1',profile,configHash,modelManifestHash:'0'.repeat(64)},pages:[],nodes,spans,quality:{state:nodes.length?'ready':'needs_review',warnings:nodes.length?[]:['文件没有可检索文字。'],failedPages:[],ocrPages:[]}};
 validateDocumentIR(ir);await writeFile(join(workDir,'ir.json'),JSON.stringify(ir));return {ir,workDir};
}
