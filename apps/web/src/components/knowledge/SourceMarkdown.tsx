import { Fragment, createElement, useEffect, useMemo, useRef, type ReactNode } from 'react';
import type { Root, RootContent } from 'mdast';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import { exactQuoteRange, HighlightedText } from '../evidence/highlight-text.tsx';
import { scrollToSourceQuote } from './SourceFullText.tsx';

const parser = unified().use(remarkParse).use(remarkGfm);
type Node = RootContent | Root;

// Render document nodes as React elements. Embedded HTML remains literal text;
// remote images and embedded media must not make requests from a private reader.
export default function SourceMarkdown({ text, quote }: { text: string; quote?: string | undefined }) {
  const tree = useMemo(() => parser.parse(text), [text]);
  const range = useMemo(() => exactQuoteRange(text, quote), [text, quote]);
  const root = useRef<HTMLElement>(null);
  useEffect(() => scrollToSourceQuote(root.current), [text, quote]);

  function render(node: Node): ReactNode {
    const children = node.type !== 'table' && 'children' in node
      ? node.children.map((child, i) => <Fragment key={i}>{render(child)}</Fragment>) : null;
    switch (node.type) {
      case 'root': return children;
      case 'heading': return createElement('h' + node.depth, {}, children);
      case 'paragraph': return <p>{children}</p>;
      case 'text': {
        const start = node.position?.start.offset;
        const end = node.position?.end.offset;
        if (range && start !== undefined && end !== undefined && start < range[1] && end > range[0]
          && text.slice(start, end) === node.value) {
          return <HighlightedText text={node.value} range={[Math.max(0, range[0] - start), Math.min(node.value.length, range[1] - start)]}/>;
        }
        return node.value;
      }
      case 'emphasis': return <em>{children}</em>;
      case 'strong': return <strong>{children}</strong>;
      case 'delete': return <del>{children}</del>;
      case 'inlineCode': return <code>{node.value}</code>;
      case 'code': return <pre tabIndex={0}><code>{node.value}</code></pre>;
      case 'blockquote': return <blockquote>{children}</blockquote>;
      case 'list': return node.ordered ? <ol start={node.start ?? undefined}>{children}</ol> : <ul>{children}</ul>;
      case 'listItem': return <li>{typeof node.checked === 'boolean' && <input type="checkbox" disabled checked={node.checked}/>} {children}</li>;
      case 'table': return <div className="source-md-table" tabIndex={0}><table>
        {node.children.map((row, i) => {
          const Section = i === 0 ? 'thead' : 'tbody';
          const Cell = i === 0 ? 'th' : 'td';
          return <Section key={i}><tr>{row.children.map((cell, j) => <Cell key={j}>{render(cell)}</Cell>)}</tr></Section>;
        })}
      </table></div>;
      case 'thematicBreak': return <hr/>;
      case 'break': return <br/>;
      case 'link': return /^https?:\/\//iu.test(node.url)
        ? <a href={node.url} target="_blank" rel="noreferrer">{children}</a> : children;
      case 'image': return node.alt || '图片';
      case 'html': return node.value;
      default: return children ?? text.slice(node.position?.start.offset, node.position?.end.offset);
    }
  }
  return <article ref={root} className="source-markdown">{render(tree)}</article>;
}
