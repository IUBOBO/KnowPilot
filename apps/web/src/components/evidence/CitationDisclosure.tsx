import type {ReactNode} from 'react';

export function CitationDisclosure({count, children}: {count: number; children: ReactNode}) {
  if (!count) return null;
  if (count === 1) return children;
  return <details className="ask-history-more">
    <summary>引用位置（{count} 处）</summary>
    {children}
  </details>;
}
