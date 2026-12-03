import {useState} from 'react';
import {reprintedImpactCandidate, rankingDimension, rankingSourceLabel, type JournalDetail} from '@knowpilot/shared';
import './journal-summary.css';

const origins = {publisher:'原始发布方', reprint:'第三方转载', manual:'人工登记'};
const levels = {major:'中科院大类',minor:'中科院小类',unknown:'中科院 · 层级待核',jcr:'JCR Category'};

export function JournalSummary({journal}: {journal:JournalDetail}) {
  const metrics = journal.impactFactors ?? [];
  const years = [...new Set([...journal.rankings.map(r=>r.year), ...metrics.map(m=>m.year)])].sort((a,b)=>b-a);
  const [chosen,setChosen] = useState<number | null>(null);
  const year = chosen !== null && years.includes(chosen) ? chosen : years[0];
  if (!year) return <div className="journal-summary"><span>年度指标尚未收录</span></div>;
  const metric = metrics.find(m=>m.year===year);
  const rankings = journal.rankings.filter(r=>r.year===year);
  const historical = metric ? null : reprintedImpactCandidate(rankings,year);
  return <div className="journal-summary">
    <label>指标年份 <select aria-label={journal.name + ' 指标年份'} value={year} onChange={e=>setChosen(Number(e.target.value))}>{years.map(y=><option key={y}>{y}</option>)}</select></label>
    <div><strong>影响因子</strong> {metric ? <>{metric.value} <small title={metric.reference}>{origins[metric.origin]}</small></> :
      historical !== null ? <>{historical} <small>转载旧表 · 待核实</small></> : rankings.some(r=>r.note && /(?:影响因子|\bIF\b|\bJIF\b)/i.test(r.note)) ? '待核实（旧备注）' : '未收录'}</div>
    {(['major','minor','unknown','jcr'] as const).map(level=>{
      const rows = rankings.filter(r=>rankingDimension(r.system,r.category,r.categoryLevel).level===level);
      const render = (r:typeof rows[number]) => <span className="journal-summary-value" key={r.id}>{rankingDimension(r.system,r.category,r.categoryLevel).name || '未注明学科'} <b>{r.rank}</b> <small>{rankingSourceLabel(r.source,r.sourceUrl)} · {r.verified ? '已核对' : '待核实'}</small></span>;
      if (!rows.length) return null;
      return <div key={level}><strong>{levels[level]}</strong> {render(rows[0]!)}{rows.length>1 && <details><summary>其余 {rows.length-1} 个学科</summary>{rows.slice(1).map(render)}</details>}</div>;
    })}
    {!rankings.length && <span>本年度尚无分区记录</span>}
  </div>;
}
