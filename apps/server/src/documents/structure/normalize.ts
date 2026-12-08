import {createHash} from 'node:crypto';
import {validateDocumentIR,type DocumentIR,type DocumentNode,type DocumentSpan} from '@knowpilot/shared';
import type {WorkerMeta,ParseProfile} from '../parser/worker.ts';
import {calibrateOcrMetrics} from './ocr-calibration.ts';

const obj=(v:unknown):Record<string,unknown>=>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Malformed parser object');return v as Record<string,unknown>;};
const list=(v:unknown):unknown[]=>Array.isArray(v)?v:[];
const num=(v:unknown,fallback=0)=>typeof v==='number'&&Number.isFinite(v)?v:fallback;
const str=(v:unknown)=>typeof v==='string'?v:'';
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const utf16=(s:string,cp:number)=>Array.from(s).slice(0,Math.max(0,cp)).join('').length;
export interface NormalizeInput{parseId:string;sourceId:string;workspaceId:string;originalSha256:string;format:'pdf'|'docx';profile:ParseProfile;configHash:string;modelManifestHash:string}

/** Canonical ordering and provenance are independent of every retrieval/chunk policy. */
export function normalizeDocling(raw:unknown,meta:WorkerMeta,input:NormalizeInput):DocumentIR{
 const data=obj(raw),lookup=new Map<string,Record<string,unknown>>();
 for(const kind of ['texts','tables','pictures','groups'])for(const value of list(data[kind])){const item=obj(value),ref=str(item['self_ref']);if(ref)lookup.set(ref,item);}
 const ordered:Record<string,unknown>[]=[],seen=new Set<string>();
 function visit(ref:string){if(seen.has(ref))return;seen.add(ref);const item=lookup.get(ref);if(!item)return;
  if(item['label']!=='list'&&item['label']!=='ordered_list'&&item['label']!=='unspecified')ordered.push(item);
  for(const child of list(item['children']))visit(str(obj(child)['$ref']));
  for(const caption of list(item['captions']))visit(str(obj(caption)['$ref']));
 }
 for(const child of list(obj(data['body'])['children']))visit(str(obj(child)['$ref']));
 const nodes:DocumentNode[]=[],spans:DocumentSpan[]=[],headings:{id:string;text:string;level:number}[]=[];
 let clause:{id:string;label:string}|undefined;
 const warnings=[...meta.warnings];
 for(const [order,item]of ordered.entries()){
  const label=str(item['label']);let kind:DocumentNode['kind']=label==='section_header'||label==='title'?'heading':label==='table'?'table':label==='formula'?'formula':label==='picture'?'picture':label==='caption'?'caption':label==='footnote'?'footnote':label==='reference'?'reference':label==='list_item'?'list':label==='code'?'code':'body';
  const id='n-'+digest([input.parseId,item['self_ref']]).slice(0,24);
  let text=str(item['text'])||str(item['orig']);
  const table=kind==='table'?tableOf(item):undefined;if(table)text=renderCanonicalTable(table);
  if(text.length>2_000_000)throw Error('Parser node exceeds canonical text limit');
  const newClause=text.match(/^(第[一二三四五六七八九十百千零〇\d]+条|Article\s+\d+|附件[一二三四五六七八九十\d]+)/iu)?.[1];
  if(kind==='heading'){
   const level=Math.max(1,Math.min(32,num(item['level'],1)));while(headings.at(-1)&&headings.at(-1)!.level>=level)headings.pop();clause=undefined;
  }
  if(newClause)clause={id,label:newClause};
  const parent=kind==='heading'?headings.at(-1)?.id:clause&&clause.id!==id?clause.id:headings.at(-1)?.id;
  const sectionPath=headings.map(h=>h.text);if(clause&&!sectionPath.includes(clause.label))sectionPath.push(clause.label);
  const node:DocumentNode={id,parentId:parent??null,order,kind,text,sectionPath,spanIds:[],links:[],...(table?{table}:{})};
  for(const [index,value]of list(item['prov']).entries()){
   const prov=obj(value),pageIndex=input.format==='pdf'?num(prov['page_no'],-1)-1:null;
   if(pageIndex!==null&&(pageIndex<0||!meta.pages.some(p=>p.pageIndex===pageIndex))){warnings.push('解析器返回了无效页码，已拒绝该位置。');continue;}
   const page=meta.pages.find(p=>p.pageIndex===pageIndex),rawBox=prov['bbox']?obj(prov['bbox']):undefined;
   let box:DocumentSpan['box']=null;
   if(rawBox&&page){const x1=num(rawBox['l']),x2=num(rawBox['r']),t=num(rawBox['t']),b=num(rawBox['b']);const top=rawBox['coord_origin']==='BOTTOMLEFT'?page.height-t:t,bottom=rawBox['coord_origin']==='BOTTOMLEFT'?page.height-b:b;
    box=[Math.max(0,Math.min(1,x1/page.width)),Math.max(0,Math.min(1,Math.min(top,bottom)/page.height)),Math.max(0,Math.min(1,x2/page.width)),Math.max(0,Math.min(1,Math.max(top,bottom)/page.height))];
   }
   const charspan=list(prov['charspan']),transformed=kind==='table'||kind==='formula'||text!==str(item['orig']);
   const start=transformed?0:utf16(text,num(charspan[0])),end=transformed?text.length:utf16(text,num(charspan[1],Array.from(text).length));
   const span:DocumentSpan={id:`${id}-s${index}`,nodeId:id,start,end,pageIndex,box,precision:box?'exact_region':'unmapped'};
   spans.push(span);node.spanIds.push(span.id);
  }
  if(!node.spanIds.length){const span:DocumentSpan={id:id+'-s0',nodeId:id,start:0,end:text.length,pageIndex:null,box:null,precision:'unmapped'};spans.push(span);node.spanIds.push(span.id);}
  if(kind==='formula')warnings.push('公式由本地模型识别，关键符号请对照原件；区域定位不代表公式语义已核实。');
  if(kind==='heading')headings.push({id,text,level:Math.max(1,num(item['level'],1))});
  nodes.push(node);
 }
 const ocrCorrections=calibrateOcrMetrics(nodes,spans,meta.ocrPages,input.profile);
 if(ocrCorrections.length)warnings.push(`已依据论文指标上下文校准 ${ocrCorrections.length} 处 OCR 字形；这是术语推断，原始识别文字与逐处记录保留，请对照原件核对。`);
 linkRequiredContext(nodes);
 const failedPages=meta.pages.filter(p=>p.status!=='complete').map(p=>p.pageIndex);
 const ir:DocumentIR={version:1,parseId:input.parseId,sourceId:input.sourceId,workspaceId:input.workspaceId,originalSha256:input.originalSha256,format:input.format,normalizerVersion:'ir-v1',parser:{engine:'docling',version:'2.156.0',profile:input.profile,configHash:input.configHash,modelManifestHash:input.modelManifestHash},pages:input.format==='pdf'?meta.pages:[],nodes,spans,quality:{state:failedPages.length||meta.status!=='success'||meta.errors.length||meta.lowConfidencePages?.length||!nodes.some(n=>n.text.trim())?'needs_review':'ready',warnings:[...new Set(warnings)],failedPages,ocrPages:meta.ocrPages,...(ocrCorrections.length?{ocrCorrections}:{})}};
 validateDocumentIR(ir);return ir;
}

function tableOf(item:Record<string,unknown>):DocumentNode['table']{
 const data=obj(item['data']),rows=num(data['num_rows']),columns=num(data['num_cols']);if(rows<1||columns<1)return undefined;
 const cells=list(data['table_cells']).map(value=>{const c=obj(value);return {row:num(c['start_row_offset_idx']),column:num(c['start_col_offset_idx']),rowSpan:Math.max(1,num(c['row_span'],1)),columnSpan:Math.max(1,num(c['col_span'],1)),text:str(c['text']),isHeader:c['column_header']===true||c['row_header']===true,spanIds:[]};});
 return {rows,columns,cells,headerRows:[...new Set(cells.filter(c=>c.isHeader).map(c=>c.row))]};
}
export function renderCanonicalTable(table:NonNullable<DocumentNode['table']>):string{
 const rows=Array.from({length:table.rows},()=>Array<string>(table.columns).fill(''));
 for(const cell of table.cells)if(rows[cell.row]&&cell.column<table.columns)rows[cell.row]![cell.column]=cell.text;
 return rows.map(row=>row.join(' | ')).join('\n');
}

/** Strong links keep their evidence; heuristic links remain labelled, never a claim of exhaustiveness. */
export function linkRequiredContext(nodes:DocumentNode[]):void{
 const definitions=nodes.filter(n=>/(?:定义|是指|本制度.*指|denotes|is defined as|means\b)/iu.test(n.text)&&n.text.length<3000);
 let previous:DocumentNode|undefined;
 for(const node of nodes){
  const link=(target:DocumentNode,relation:DocumentNode['links'][number]['relation'],confidence:'explicit'|'heuristic')=>{if(target.id!==node.id&&!node.links.some(l=>l.nodeId===target.id&&l.relation===relation))node.links.push({nodeId:target.id,relation,required:true,confidence});};
  if(node.kind==='body'||node.kind==='list'){
   for(const d of definitions)if(d.sectionPath[0]===node.sectionPath[0])link(d,'definition','heuristic');
   if(previous&&/^(?:涉及|除|但|还须|例外|Exception|Unless|However)/iu.test(node.text)){link(previous,'exception','explicit');const old=previous;previous=node;old.links.push({nodeId:node.id,relation:'exception',required:true,confidence:'explicit'});}
   for(const target of nodes){const name=target.text.match(/^(第[一二三四五六七八九十百千零〇\d]+条|Article\s+\d+|附件[一二三四五六七八九十\d]+)/iu)?.[1];if(name&&node.text.includes(name)&&target.id!==node.id)link(target,'reference','explicit');}
  }
  if(node.kind==='table')for(const next of nodes.slice(node.order+1,node.order+4))if(next.kind==='footnote'||/^(?:注[：:]|Table note|Note:)/iu.test(next.text))link(next,'footnote','explicit');
  if(node.kind==='formula')for(const next of nodes.slice(node.order+1,node.order+4))if(/(?:其中|表示|denotes|where\b)/iu.test(next.text))link(next,'formula_variable','explicit');
  if(node.kind!=='heading'&&node.text.trim())previous=node;
 }
}
