import {useEffect,useMemo,useRef} from 'react';
import {exactQuoteRange} from '../evidence/highlight-text.tsx';
import {QueryHighlights,QueryMatch} from '../evidence/QueryHighlights.tsx';
import '../evidence/document-context.css';
export function scrollToSourceQuote(root: HTMLElement | null) {
 const mark=root?.querySelector('mark:not(.query-match)') ?? root?.querySelector('.query-match');
 if(!mark)return;
 for(let parent=mark.parentElement;parent&&parent!==document.body;parent=parent.parentElement){
   if(/^(auto|scroll)$/u.test(getComputedStyle(parent).overflowY)&&parent.scrollHeight>parent.clientHeight){
     const delta=mark.getBoundingClientRect().top-parent.getBoundingClientRect().top;
     parent.scrollTop=Math.max(0,parent.scrollTop+delta-parent.clientHeight/3);
     return;
   }
 }
}
export function SourceFullText({text,quote,quoteRange,searchQuery=''}:{text:string;quote:string|undefined;quoteRange?:readonly [number, number]|null;searchQuery?:string|undefined}){
 const root=useRef<HTMLParagraphElement>(null);
 const range=useMemo(()=>quoteRange===undefined?exactQuoteRange(text,quote):quoteRange,[text,quote,quoteRange]);
 useEffect(()=>scrollToSourceQuote(root.current),[text,quote,searchQuery]);
 return <>{quote&&!range&&<p className="source-reading-note" role="status">未能在此版本唯一定位摘录，以下显示完整原文。</p>}
  <p ref={root} className="source-full-text"><QueryHighlights query={searchQuery}>{range ?
    <><QueryMatch text={text.slice(0,range[0])}/><mark>{text.slice(...range)}</mark><QueryMatch text={text.slice(range[1])}/></> :
    <QueryMatch text={text}/>}</QueryHighlights></p></>;
}
