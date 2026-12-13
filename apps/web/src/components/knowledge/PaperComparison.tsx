import type {KnowledgeAnswer} from '@knowpilot/shared';
import {QueryMatch} from '../evidence/QueryHighlights.tsx';

type Citation=KnowledgeAnswer['citations'][number];
export function PaperComparison({answer,onOpen}:{answer:KnowledgeAnswer;onOpen:(citation:Citation)=>void}){
  return <div className="kp-table-scroll"><table className="ask-answer-table"><caption>所选论文对照</caption>
    <thead><tr>{['论文','方法','数据或条件','结果'].map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead>
    <tbody>{answer.paperComparison?.map((row,r)=>{
      const paper=answer.citations[row.sourceCitation];
      return <tr key={r}><th scope="row">{paper?<button className="link-btn" onClick={()=>onOpen(paper)}><QueryMatch text={paper.title}/> · 版本 {paper.source.revision}</button>:'来源已变化'}</th>
        {row.cells.map((n,i)=>{const cite=n===null?undefined:answer.citations[n];
          return <td key={i}>{cite?<button className="link-btn" onClick={()=>onOpen(cite)}><QueryMatch text={cite.excerpt}/> [{n!+1}]</button>:'未定位到原文依据'}</td>;
        })}</tr>;
    })}</tbody></table></div>;
}
