import { useLayoutEffect, useRef, useState } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';

export default function MathFormula({ source, raw, display, scrollInline }: {
  source: string; raw: string; display: boolean; scrollInline: boolean;
}) {
  const target = useRef<HTMLSpanElement>(null);
  const scrollBox = useRef<HTMLSpanElement>(null);
  const [scrollable, setScrollable] = useState(false);

  useLayoutEffect(() => {
    const element = target.current;
    if (element === null) return;

    let showSource = false;
    try {
      katex.render(source, element, {
        displayMode: display,
        output: 'htmlAndMathml',
        trust: () => {
          showSource = true;
          return false;
        },
        strict: false,
        throwOnError: true,
        maxExpand: 200,
        maxSize: 18,
      });
    } catch {
      showSource = true;
    }
    if (showSource) {
      const fallback = document.createElement('code');
      fallback.className = 'ask-answer-math-source';
      fallback.textContent = raw;
      element.replaceChildren(fallback);
    }
    const box = scrollBox.current;
    if (box === null) return;
    const update = () => setScrollable(box.scrollWidth > box.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(box);
    return () => observer.disconnect();
  }, [source, raw, display, scrollInline]);

  if (!scrollInline) return <span ref={target} />;

  return (
    <span
      ref={scrollBox}
      className="ask-answer-math-inline"
      tabIndex={scrollable ? 0 : undefined}
      role={scrollable ? 'region' : undefined}
      aria-label={scrollable ? '回答行内公式' : undefined}
    ><span ref={target} /></span>
  );
}
