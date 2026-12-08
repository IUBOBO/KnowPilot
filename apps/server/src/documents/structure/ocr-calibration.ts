import type {DocumentIR,DocumentNode,DocumentSpan} from '@knowpilot/shared';

export const OCR_CALIBRATION_VERSION='vision-metrics-v1';
type Correction=NonNullable<DocumentIR['quality']['ocrCorrections']>[number];

/** Conservative contextual inference, never a change to the raw OCR artifact.
 * Canonical terminology: https://lightning.ai/docs/torchmetrics/stable/detection/intersection_over_union
 */
export function calibrateOcrMetrics(nodes:DocumentNode[],spans:readonly DocumentSpan[],ocrPages:readonly number[],profile:string):Correction[]{
 if(profile!=='paper-v1'||!ocrPages.length)return [];
 // A parser may label a plain-text table header as code; it can declare a
 // metric without permitting changes inside a code node itself.
 const document=nodes.map(n=>n.text).join('\n');
 const vision=/\b(?:pixels?|segmentation|mask(?:ing)?|intersection[ -]+over[ -]+union)\b|图像分割|语义分割|像素|交并比/iu.test(document);
 const declaredMetric=/(?<![A-Za-z0-9_])[Il]oU\s*[（(]\s*%\s*[)）]/u.test(document);
 if(!vision||!declaredMetric)return [];
 const corrections:Correction[]=[];
 // Identical glyphs in some scan fonts need document-level metric context.
 // Numeric values, units, negation, arbitrary words and native text are excluded.
 const matches=(text:string)=>[...text.matchAll(/(?<![A-Za-z0-9_])loU(?![A-Za-z0-9_])(?=\s*(?:(?:[:=：]\s*)?\d|[（(]\s*%\s*[)）]))/gu)];
 for(const node of nodes){
  if(node.kind!=='body'&&node.kind!=='table')continue;
  const changes=matches(node.text).filter(match=>{const start=match.index,end=start+match[0].length,locations=spans.filter(s=>s.nodeId===node.id&&s.start<end&&s.end>start);return locations.length>0&&locations.every(s=>s.pageIndex!==null&&ocrPages.includes(s.pageIndex));});
  for(const match of changes)corrections.push({nodeId:node.id,start:match.index,end:match.index+match[0].length,original:match[0],replacement:'IoU',ruleId:OCR_CALIBRATION_VERSION,method:'context_inference'});
  for(const match of [...changes].reverse())node.text=node.text.slice(0,match.index)+'IoU'+node.text.slice(match.index+match[0].length);
  if(changes.length&&node.table)for(const cell of node.table.cells)for(const match of matches(cell.text).reverse())cell.text=cell.text.slice(0,match.index)+'IoU'+cell.text.slice(match.index+match[0].length);
 }
 return corrections;
}
