import type {ChunkContextResponse} from '@knowpilot/shared';
import {HighlightedText} from './highlight-text.tsx';
import './document-context.css';
export function contextLabel(context:ChunkContextResponse){
 const reading=context.readingContext;
 if(context.archivedIndexVersion!==undefined)return '历史保留片段';
 const scope=reading?.scope??(context.chunk.page===null?'nearby':'page');
 return scope==='page'?(reading?.complete?'本页完整解析文本':'本页原文'):scope==='section'?'本节上下文':'相邻上下文';
}
export function DocumentContext({context,highlight}:{context:ChunkContextResponse;highlight?:readonly[number,number]|null}){
 const {chunk}=context;const blocks=context.archivedIndexVersion!==undefined?[chunk]:context.siblings.length?context.siblings:[chunk];
 return <section className="document-reading-context" aria-label="原文上下文"><p className="context-caption">{contextLabel(context)} · {blocks.length} 段{context.readingContext&&!context.readingContext.complete?'（节选，可继续查看当前全文）':''}</p>
 {blocks.map(part=><p key={part.id} className={'document-context-paragraph'+(part.id===chunk.id?' cited-paragraph':'')} data-cited={part.id===chunk.id?'true':undefined}><HighlightedText text={part.text} range={part.id===chunk.id?(highlight===undefined?[0,part.text.length]:highlight):null}/></p>)}</section>;
}
