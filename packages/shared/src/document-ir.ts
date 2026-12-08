import {Type,type Static} from 'typebox';
import {Value} from 'typebox/value';

export const Sha256Schema=Type.String({pattern:'^[a-f0-9]{64}$'});
const id=Type.String({minLength:1,maxLength:200,pattern:'^[A-Za-z0-9_.:-]+$'});
export const LocationPrecisionSchema=Type.Enum(['exact_text','exact_region','approximate','unmapped'] as const);
export type LocationPrecision=Static<typeof LocationPrecisionSchema>;
export const NormalizedBoxSchema=Type.Tuple([Type.Number({minimum:0,maximum:1}),Type.Number({minimum:0,maximum:1}),Type.Number({minimum:0,maximum:1}),Type.Number({minimum:0,maximum:1})]);
export const DocumentSpanSchema=Type.Object({
 id,nodeId:id,start:Type.Integer({minimum:0}),end:Type.Integer({minimum:0}),
 pageIndex:Type.Union([Type.Integer({minimum:0}),Type.Null()]),
 box:Type.Union([NormalizedBoxSchema,Type.Null()]),precision:LocationPrecisionSchema,
},{additionalProperties:false});
export type DocumentSpan=Static<typeof DocumentSpanSchema>;
export const SourceRangeSchema=Type.Object({nodeId:id,start:Type.Integer({minimum:0}),end:Type.Integer({minimum:0})},{additionalProperties:false});
export type SourceRange=Static<typeof SourceRangeSchema>;
const tableCell=Type.Object({row:Type.Integer({minimum:0}),column:Type.Integer({minimum:0}),rowSpan:Type.Integer({minimum:1}),columnSpan:Type.Integer({minimum:1}),text:Type.String({maxLength:100000}),isHeader:Type.Boolean(),spanIds:Type.Array(id)},{additionalProperties:false});
export const DocumentNodeSchema=Type.Object({
 id,parentId:Type.Union([id,Type.Null()]),order:Type.Integer({minimum:0}),
 kind:Type.Enum(['heading','body','list','table','formula','picture','caption','footnote','reference','code'] as const),
 text:Type.String({maxLength:2000000}),sectionPath:Type.Array(Type.String({maxLength:500}),{maxItems:32}),
 spanIds:Type.Array(id),links:Type.Array(Type.Object({nodeId:id,relation:Type.Enum(['definition','exception','table_header','footnote','formula_variable','reference','caption'] as const),required:Type.Boolean(),confidence:Type.Enum(['explicit','heuristic'] as const)},{additionalProperties:false})),
 table:Type.Optional(Type.Object({rows:Type.Integer({minimum:1}),columns:Type.Integer({minimum:1}),cells:Type.Array(tableCell),headerRows:Type.Array(Type.Integer({minimum:0}))},{additionalProperties:false})),
},{additionalProperties:false});
export type DocumentNode=Static<typeof DocumentNodeSchema>;
export const DocumentIRSchema=Type.Object({
 version:Type.Literal(1),parseId:id,sourceId:id,workspaceId:id,originalSha256:Sha256Schema,
 format:Type.Enum(['pdf','docx','md','txt','doc','ppt','pptx'] as const),normalizerVersion:Type.Literal('ir-v1'),
 previewPdfSha256:Type.Optional(Sha256Schema),
 parser:Type.Object({engine:Type.Enum(['docling','markdown_ast','text'] as const),version:Type.String({minLength:1,maxLength:100}),profile:Type.Enum(['paper-v1','regulation-v1','general-v1'] as const),configHash:Sha256Schema,modelManifestHash:Sha256Schema},{additionalProperties:false}),
 pages:Type.Array(Type.Object({pageIndex:Type.Integer({minimum:0}),width:Type.Number({exclusiveMinimum:0}),height:Type.Number({exclusiveMinimum:0}),rotation:Type.Enum([0,90,180,270] as const),status:Type.Enum(['complete','failed','unreadable'] as const)},{additionalProperties:false})),
 nodes:Type.Array(DocumentNodeSchema,{maxItems:100000}),spans:Type.Array(DocumentSpanSchema,{maxItems:500000}),
 quality:Type.Object({state:Type.Enum(['ready','needs_review'] as const),warnings:Type.Array(Type.String({maxLength:2000})),failedPages:Type.Array(Type.Integer({minimum:0})),ocrPages:Type.Array(Type.Integer({minimum:0})),ocrCorrections:Type.Optional(Type.Array(Type.Object({nodeId:id,start:Type.Integer({minimum:0}),end:Type.Integer({minimum:0}),original:Type.String({minLength:1,maxLength:64}),replacement:Type.String({minLength:1,maxLength:64}),ruleId:Type.String({minLength:1,maxLength:80}),method:Type.Literal('context_inference')},{additionalProperties:false}),{maxItems:100000}))},{additionalProperties:false}),
},{additionalProperties:false});
export type DocumentIR=Static<typeof DocumentIRSchema>;

/** All offsets crossing Python/TS/UI are UTF-16 half-open intervals. */
export function validUtf16Boundary(text:string,offset:number):boolean{
 if(!Number.isInteger(offset)||offset<0||offset>text.length)return false;
 return !(offset>0&&offset<text.length&&/[\uD800-\uDBFF]/u.test(text[offset-1]!)&&/[\uDC00-\uDFFF]/u.test(text[offset]!));
}

/** Structural validation adds relations/ranges that cannot be expressed by JSON schema. */
export function validateDocumentIR(value:unknown):asserts value is DocumentIR{
 if(!Value.Check(DocumentIRSchema,value))throw Error('Invalid document IR schema');
 const nodes=new Map(value.nodes.map(n=>[n.id,n])),spans=new Map(value.spans.map(s=>[s.id,s]));
 if(nodes.size!==value.nodes.length||spans.size!==value.spans.length)throw Error('Duplicate IR identity');
 const pages=new Set(value.pages.map(p=>p.pageIndex));
 const derived=['doc','ppt','pptx'].includes(value.format);
 if(derived!==Boolean(value.previewPdfSha256))throw Error('Missing or unexpected preview PDF identity');
 const paginated=value.format==='pdf'||derived;
 if(pages.size!==value.pages.length||!paginated&&value.pages.length)throw Error('Invalid page identity');
 for(let i=0;i<value.pages.length;i++)if(!pages.has(i))throw Error('Missing requested page status');
 for(const n of value.nodes){
  if(n.parentId&&!nodes.has(n.parentId))throw Error('Missing IR parent');
  const ancestors=new Set([n.id]);let p=n.parentId;
  while(p){if(ancestors.has(p))throw Error('Cyclic IR parent');ancestors.add(p);p=nodes.get(p)!.parentId;}
  for(const sid of n.spanIds)if(spans.get(sid)?.nodeId!==n.id)throw Error('Invalid node span mapping');
  for(const link of n.links)if(!nodes.has(link.nodeId)||link.nodeId===n.id)throw Error('Invalid structural link');
  if(n.table)for(const cell of n.table.cells){if(cell.row+cell.rowSpan>n.table.rows||cell.column+cell.columnSpan>n.table.columns||cell.spanIds.some(s=>!spans.has(s)))throw Error('Invalid table grid');}
 }
 for(const s of value.spans){
  const n=nodes.get(s.nodeId);if(!n||s.end<s.start||!validUtf16Boundary(n.text,s.start)||!validUtf16Boundary(n.text,s.end))throw Error('Invalid UTF-16 source range');
  if(s.pageIndex!==null&&(!pages.has(s.pageIndex)||!paginated))throw Error('Invented source page');
  if(s.box&&(s.pageIndex===null||s.box[0]>s.box[2]||s.box[1]>s.box[3]))throw Error('Invalid normalized source box');
  if(s.precision==='exact_region'&&!s.box)throw Error('Region precision requires geometry');
 }
 for(const p of [...value.quality.failedPages,...value.quality.ocrPages])if(!pages.has(p))throw Error('Invalid quality page');
 for(const c of value.quality.ocrCorrections??[]){const node=nodes.get(c.nodeId);if(!node||c.end-c.start!==c.original.length||c.original.length!==c.replacement.length||c.original===c.replacement||!validUtf16Boundary(node.text,c.start)||!validUtf16Boundary(node.text,c.end)||node.text.slice(c.start,c.end)!==c.replacement)throw Error('Invalid OCR correction provenance');}
 if(value.quality.state==='ready'&&(value.quality.failedPages.length||value.pages.some(p=>p.status!=='complete')))throw Error('Incomplete parse cannot be ready');
}

export function canonicalDocumentText(ir:DocumentIR):string{
 return [...ir.nodes].sort((a,b)=>a.order-b.order).map(n=>n.text).filter(Boolean).join('\n\n');
}
