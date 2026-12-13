import {AppError,type KnowledgeAnswer,type SourceRefV2} from '@knowpilot/shared';
import type {PgDatabase} from '../db/pg-database.ts';
import {withWriteTransaction} from '../db/index.ts';
import {canonicalRef} from '../retrieval/unified.ts';
import {countAnswerOperation} from './answer-operations.ts';

const dimensions=[
  {name:'方法',pattern:'方法|采用|提出|构建|设计了|训练|method|approach|we propose|we train|model architecture'},
  {name:'数据或条件',pattern:'数据集|样本|实验设置|数据来源|实验条件|受试者|dataset|data set|benchmark|participants|experimental setup|samples'},
  {name:'结果',pattern:'结果|准确率|召回率|提升|降低|达到|accuracy|recall|outperform|results|improved|achieved'},
] as const;
type Part={kind:'document';workspace_id:string;source_id:string;revision:number;content_hash:string;body:string;locator:Record<string,unknown>};
type Paper={id:string;title:string;material:string|null;revision:number;pending_revision:number|null};
const split=new Intl.Segmenter(undefined,{granularity:'sentence'});
const comparison=/(?:对比|比较|对照|异同|差异|分别采用|compare|comparison|versus|\bvs\b)/iu;
export function isPaperComparison(text:string){return comparison.test(text);}
export async function namedPaperIds(db:PgDatabase,query:string):Promise<string[]|undefined>{
  const titles=[...new Set(Array.from(query.matchAll(/《([^《》\r\n]+)》/gu),match=>match[1]!.trim()))];
  if(titles.length<2||titles.length>4)return undefined;
  const rows=await db.postgres.query<{id:string}>(`SELECT min(s.id) AS id
    FROM platform_sources s JOIN documents d ON d.id=s.id AND d.workspace_id=s.workspace_id
    WHERE s.title=ANY($1::text[]) AND d.material='paper' AND s.kind='document' AND s.state='published'
      AND knowpilot.source_is_grounded(s.id,s.current_revision)
    GROUP BY s.title HAVING count(*)=1 ORDER BY array_position($1::text[],s.title)`,[titles]);
  return rows.length===titles.length?rows.map(row=>row.id):undefined;
}
function extract(part:Part,pattern:string){
  const match=new RegExp(pattern,'iu');
  const heading=Array.isArray(part.locator['sectionPath'])?part.locator['sectionPath'].join(' '):'';
  const sentences=part.body.split(/[\n\r]+/u).flatMap(line=>Array.from(split.segment(line),word=>word.segment.trim()))
    .filter(line=>line.length>=6&&!/^#{1,6}\s/u.test(line)&&!/^([A-Za-z]+\s*){1,3}[:：]?$/u.test(line));
  const suitable=(line:string)=>!/(?:未(?:单独)?(?:报告|说明|提供|披露)|无可用结果|not reported|not provided)/iu.test(line);
  const sentence=sentences.find(line=>match.test(line)&&suitable(line))??(match.test(heading)?sentences.find(suitable):undefined);
  if(!sentence)return undefined;
  // Preserve a literal excerpt even for long OCR paragraphs, centered on the actual marker.
  const index=Math.max(0,sentence.search(match)-70);
  return sentence.slice(index,index+300);
}

/** Read each paper separately; a long paper cannot push another paper's evidence out of the comparison. */
export async function comparePapers(db:PgDatabase,ids:string[]):Promise<KnowledgeAnswer|undefined>{
  if(ids.length<2||ids.length>4)return undefined;
  return withWriteTransaction(db,async()=>{
    const papers=await db.postgres.query<Paper>(`SELECT s.id,s.title,s.current_revision AS revision,s.pending_revision,d.material
      FROM platform_sources s LEFT JOIN documents d ON d.id=s.id AND d.workspace_id=s.workspace_id WHERE s.id=ANY($1::text[]) AND s.kind='document'
      AND s.state='published' AND knowpilot.source_is_grounded(s.id,s.current_revision) ORDER BY array_position($1::text[],s.id)`,[ids]);
    if(papers.length!==ids.length)throw new AppError('not_found','所选论文已变化、未就绪或不可访问，请重新选择。');
    if(papers.some(p=>p.material!=='paper'))return undefined;
    const citations:KnowledgeAnswer['citations']=[],rows:NonNullable<KnowledgeAnswer['paperComparison']>=[],body:string[]=[];
    function cite(part:Part,title:string,excerpt:string){
      const source:SourceRefV2=canonicalRef(part);
      const previous=citations.findIndex(c=>c.source.kind==='document'&&source.kind==='document'&&c.source.sourceId===source.sourceId&&c.source.locator.chunkId===source.locator.chunkId&&c.excerpt===excerpt);
      if(previous!==-1)return previous;
      citations.push({source,title,excerpt,verification:'excerpt_matched'});return citations.length-1;
    }
    for(const paper of papers){
      const cells:(number|null)[]=[];
      let reference:number|undefined;
      for(const axis of dimensions){
        countAnswerOperation('document.read');
        const parts=await db.postgres.query<Part>(`SELECT s.workspace_id,s.id AS source_id,s.kind,v.revision,v.content_hash,p.body,p.locator
          FROM platform_sources s JOIN source_versions v ON v.source_id=s.id JOIN source_parts p ON p.source_id=v.source_id AND p.revision=v.revision
          WHERE s.id=$1 AND v.revision=$2 AND p.record_kind IN ('document_child','document_chunk') AND length(trim(p.body))>0
          ORDER BY (coalesce(p.locator->>'sectionPath','')~*$3) DESC,(p.body~*$3) DESC,p.ordinal LIMIT 16`,[paper.id,paper.revision,axis.pattern]);
        if(reference===undefined&&parts[0])reference=cite(parts[0],paper.title,parts[0].body.slice(0,100));
        let cell:number|null=null;
        for(const part of parts){const excerpt=extract(part,axis.pattern);if(excerpt){cell=cite(part,paper.title,excerpt);break;}}
        cells.push(cell);
      }
      if(reference===undefined)throw new AppError('invalid_argument','所选论文没有可定位的正式分块，请检查解析进度。');
      rows.push({sourceCitation:reference,cells});
      body.push('《'+paper.title+'》版本 '+paper.revision,...cells.map((n,i)=>dimensions[i]!.name+'：'+(n===null?'未定位到原文依据':citations[n]!.excerpt+' ['+(n+1)+']')));
    }
    return {version:2,mode:'evidence_only',text:body.join('\n'),paperComparison:rows,citations,diagnostics:papers.some(p=>p.pending_revision)?['index_stale']:[]};
  });
}
