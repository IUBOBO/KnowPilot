import { lazy, Suspense, useId, type ReactNode } from 'react';
import {
  answerInlineToken, MAX_ANSWER_FORMULA_LENGTH,
  readAnswerCodeFence, readAnswerDisplayMath, readAnswerTable, type Citation,
} from '@knowpilot/shared';
import { formatAnswerQueryTimes } from '../../format.ts';
import { renderAnswerCitations, type CitationOpenContext } from './AnswerSources.tsx';
import { answerEquations, equationLabels, prepareEquation, type EquationReference } from './answer-equations.ts';
import './answer-markdown.css';

const MathFormula = lazy(() => import('./MathFormula.tsx').catch(() => ({
  default: ({ raw }: { raw: string }) => <code className="ask-answer-math-source">{raw}</code>,
})));
const DETAILS_HEADING = /^##[ \t]+详细说明[ \t]*[：:]?[ \t]*$/u;
type EquationReferences = ReadonlyMap<string, EquationReference>;

function AnswerMath({ source, raw, display = false, standalone = false, equations }: {
  source: string; raw: string; display?: boolean; standalone?: boolean; equations: EquationReferences;
}) {
  const fallback = <code className="ask-answer-math-source">{raw}</code>;
  const prepared = source.length > MAX_ANSWER_FORMULA_LENGTH ? undefined : prepareEquation(source, equations);
  const formula = prepared === undefined ? fallback : prepared.missing ? <>
    {fallback} <span className="ask-answer-math-missing">公式主体缺失，请核对原文。</span>
  </> : <Suspense fallback={fallback}>
    <MathFormula source={prepared.rendered} raw={raw} display={display} scrollInline={!standalone} />
  </Suspense>;
  const target = standalone ? Array.from(equationLabels(source).keys(), (label) => equations.get(label))
    .find((reference) => reference !== undefined) : undefined;
  return standalone
    ? <div className="ask-answer-math-display" id={target?.id} role="region" aria-label="回答公式"
        data-answer-formula={raw} tabIndex={0}>{formula}</div>
    : <span className="ask-answer-formula" data-answer-formula={raw}>{formula}</span>;
}

export function FinalAnswerBody({ text, byId, citationOpen }: {
  text: string;
  byId: ReadonlyMap<string, Citation>;
  citationOpen?: CitationOpenContext;
}) {
  const equations = answerEquations(text, useId());
  const sources = citationOpen === undefined ? { byId, equations } : { byId, citationOpen, equations };
  const lines = text.split(/\r?\n/u);
  let detailAt = -1;
  for (let i = 0; i < lines.length;) {
    const code = readAnswerCodeFence(lines, i);
    const math = code === null ? readAnswerDisplayMath(lines, i) : null;
    const block = code ?? math;
    if (block !== null) {
      i = block.end;
      continue;
    }
    if (DETAILS_HEADING.test(lines[i]!)) {
      detailAt = i;
      break;
    }
    i += 1;
  }
  if (detailAt < 0) return <AnswerBody text={text} {...sources} />;

  const summary = lines.slice(0, detailAt).join('\n').trim();
  const details = lines.slice(detailAt + 1).join('\n').trim();
  if (!summary) return <AnswerBody text={details} {...sources} />;
  return (
    <>
      <AnswerBody text={summary} {...sources} />
      {details !== '' && details !== summary && (
        <details className="answer-notes answer-detail-disclosure">
          <summary>详细说明</summary>
          <AnswerBody text={details} {...sources} />
        </details>
      )}
    </>
  );
}

export function AnswerBody({ text, byId, citationOpen, equations: answerRefs }: {
  text: string; byId: ReadonlyMap<string, Citation>; citationOpen?: CitationOpenContext; equations?: EquationReferences;
}) {
  const lines = text.split(/\r?\n/u);
  const prefix = useId();
  const equations = answerRefs ?? answerEquations(text, prefix);
  const blocks: ReactNode[] = [];
  let start = 0;

  function addProse(end: number) {
    const prose = lines.slice(start, end).join('\n').trim();
    if (prose) blocks.push(<p className="answer-body" key={start}>{renderAnswerInline(prose, byId, equations, citationOpen)}</p>);
  }

  for (let i = 0; i < lines.length;) {
    const line = lines[i]!;
    const fence = readAnswerCodeFence(lines, i);
    const math = fence === null ? readAnswerDisplayMath(lines, i) : null;
    if (fence !== null) {
      addProse(i);
      blocks.push(fence.isMath
        ? <AnswerMath key={i} source={fence.code} raw={lines.slice(i, fence.end).join('\n')} display standalone equations={equations} />
        : <pre className="ask-answer-code" key={i} tabIndex={0} role="region" aria-label="回答代码"><code>{fence.code}</code></pre>);
      i = start = fence.end;
      continue;
    }
    if (math !== null) {
      addProse(i);
      blocks.push(<AnswerMath key={i} source={math.source} raw={math.raw} display standalone equations={equations} />);
      if (math.tail.trim() !== '') {
        blocks.push(<p key={'formula-tail-' + i} className="answer-body">
          {renderAnswerInline(math.tail.trimStart(), byId, equations, citationOpen)}
        </p>);
      }
      i = start = math.end;
      continue;
    }

    const table = readAnswerTable(lines, i);
    const heading = /^ {0,3}#{1,6}\s+(\S.*)$/u.exec(line);
    const item = answerListItem(line);
    if (table !== null) {
      addProse(i);
      blocks.push(
        <div className="ask-table-scroll" key={'table-' + i} tabIndex={0} role="region" aria-label="回答表格">
          <table className="ask-answer-table" style={{ minWidth: table.headers.length * 7.5 + 'rem' }}>
            <thead><tr>{table.headers.map((cell, col) => <th scope="col" key={col}>{renderAnswerInline(cell, byId, equations, citationOpen)}</th>)}</tr></thead>
            <tbody>
              {table.rows.map((row, index) => (
                <tr key={index}>
                  {row.cells.map((cell, col) => (
                    <td key={col}>{renderAnswerInline(cell, byId, equations, citationOpen)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      i = table.end;
    } else if (item !== null) {
      addProse(i);
      const listStart = i;
      const children: ReactNode[] = [];
      for (let row: ReturnType<typeof answerListItem> = item; row !== null && row.ordered === item.ordered; row = answerListItem(lines[i] ?? '')) {
        children.push(<li key={i}>{renderAnswerInline(row.text, byId, equations, citationOpen)}</li>);
        i += 1;
      }
      blocks.push(item.ordered
        ? <ol className="ask-answer-list" key={listStart} start={item.ordinal}>{children}</ol>
        : <ul className="ask-answer-list" key={listStart}>{children}</ul>);
    } else if (heading !== null) {
      addProse(i);
      blocks.push(<h3 className="ask-answer-heading" key={i}>{renderAnswerInline(heading[1]!, byId, equations, citationOpen)}</h3>);
      i += 1;
    } else if (line.trim() === '') {
      addProse(i);
      i += 1;
    } else {
      i += 1;
      continue;
    }
    start = i;
  }
  addProse(lines.length);
  return <div className="ask-answer-copy">{blocks}</div>;
}

function answerListItem(line: string) {
  const match = /^ {0,3}(?:[-*+]|(\d{1,9})[.)])\s+(\S.*)$/u.exec(line);
  return match === null ? null : { ordered: match[1] !== undefined, ordinal: Number(match[1] ?? 1), text: match[2]! };
}

function renderAnswerInline(text: string, byId: ReadonlyMap<string, Citation>, equations: EquationReferences, citationOpen?: CitationOpenContext): ReactNode[] {
  const nodes: ReactNode[] = [];
  let end = 0;
  for (const token of text.matchAll(answerInlineToken())) {
    const start = token.index;
    if (start > end) nodes.push(<span key={end}>{renderAnswerCitations(formatAnswerQueryTimes(text.slice(end, start)), byId, citationOpen)}</span>);
    const { escaped, code, paren, dollar, displayDollar, displayBracket, ref, label, strong, emphasis, scriptTag, scriptText, bare } = token.groups!;
    const display = displayDollar ?? displayBracket;
    const formula = display ?? paren ?? dollar;
    if (escaped !== undefined) nodes.push(<span key={start}>{escaped}</span>);
    else if (code !== undefined) nodes.push(<code key={start}>{code}</code>);
    else if (scriptTag !== undefined) {
      const Tag = scriptTag === 'sub' ? 'sub' : 'sup';
      nodes.push(<Tag key={start} data-answer-formula={token[0]}>{scriptText}</Tag>);
    } else if (bare !== undefined) {
      // In plain notation 10^-12 means 10^{-12}. TeX needs explicit grouping.
      const tex = bare.replaceAll('−', '-').replace(/([_^])([+-]?\d+)/gu, '$1{$2}');
      nodes.push(<AnswerMath key={start} source={tex} raw={bare} equations={equations} />);
    } else if (formula !== undefined) {
      nodes.push(<AnswerMath key={start} source={formula} raw={token[0]} display={display !== undefined} equations={equations} />);
    } else if (ref !== undefined) {
      const target = equations.get(label!);
      if (target === undefined) nodes.push(<code key={start}>{token[0]}</code>);
      else {
        const number = target.tag ?? label!;
        const rendered = ref === 'eqref' ? '（' + number + '）' : number;
        nodes.push(<a key={start} className="ask-equation-ref" href={'#' + target.id} aria-label={'公式' + rendered}>{rendered}</a>);
      }
    } else if (strong !== undefined) {
      const bold = strong.trim();
      nodes.push(bold ? <strong key={start}>{renderAnswerInline(bold, byId, equations, citationOpen)}</strong> : <span key={start}>{token[0]}</span>);
    } else if (emphasis !== undefined) {
      nodes.push(<em key={start}>{renderAnswerInline(emphasis, byId, equations, citationOpen)}</em>);
    }
    end = start + token[0].length;
  }
  if (end < text.length) nodes.push(<span key={end}>{renderAnswerCitations(formatAnswerQueryTimes(text.slice(end)), byId, citationOpen)}</span>);
  return nodes;
}
