import {useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode} from 'react';

const ratioKey = 'knowpilot.research.split-ratio.v1';
const defaultAnswerRatio = 70;
function savedRatio() {
  try {
    const value = Number(localStorage.getItem(ratioKey));
    if (Number.isFinite(value) && value >= 24 && value <= 80) return value;
  } catch { /* Use the standard layout when browser storage is unavailable. */ }
  return defaultAnswerRatio;
}

export function AskWorkspace({children, sidebar, mobileSide, onMobileChange, retrieval = false}: {
  children: ReactNode; sidebar: ReactNode; mobileSide: boolean; onMobileChange: (value: boolean) => void;
  retrieval?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const sideId = useId();
  const [width, setWidth] = useState(0);
  const [ratio, setRatio] = useState(savedRatio);
  const narrow = width < 860;
  const usable = Math.max(width - 16, 1);
  const min = Math.max(24, Math.ceil(326 / usable * 100));
  const max = Math.min(80, 100 - Math.ceil(282 / usable * 100));
  const clamp = (value: number) => Math.min(max, Math.max(min, value));
  const shown = narrow ? defaultAnswerRatio : clamp(ratio);
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(element);
    return () => resize.disconnect();
  }, []);
  function persist(value: number) {
    const next = clamp(value);
    setRatio(next);
    try { localStorage.setItem(ratioKey, String(next)); } catch { /* Layout remains usable. */ }
  }
  function ratioAt(clientX: number) {
    return clamp((clientX - (host.current?.getBoundingClientRect().left ?? 0) - 8) / usable * 100);
  }
  return <div ref={host} className={'ask-workspace research-split' + (retrieval ? ' knowledge-split chat-workspace' : '') + (narrow ? ' compact' : ' ask-workspace-with-reader')}
    style={{'--research-answer-fr':shown+'fr','--research-side-fr':(100-shown)+'fr'} as CSSProperties}>
    {narrow && <nav className="research-pane-switch" aria-label="工作区域">
      <button type="button" aria-pressed={!mobileSide} onClick={()=>onMobileChange(false)}>{retrieval ? '检索' : '问答'}</button>
      <button type="button" aria-pressed={mobileSide} onClick={()=>onMobileChange(true)}>{retrieval ? '会话与原文' : '侧栏'}</button>
    </nav>}
    <section className="ask-conversation" hidden={narrow && mobileSide}>{children}</section>
    {!narrow && <div className="research-resizer" role="separator" tabIndex={0} aria-label="调整回答与侧栏宽度"
      aria-controls={sideId} aria-orientation="vertical" aria-valuemin={min} aria-valuemax={max} aria-valuenow={Math.round(shown)}
      aria-valuetext={'回答占 '+Math.round(shown)+'%'} title="拖动调整宽度，双击恢复 7∶3"
      onPointerDown={e=>{if(e.button===0){e.preventDefault();e.currentTarget.focus({preventScroll:true});e.currentTarget.setPointerCapture(e.pointerId);}}}
      onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))setRatio(ratioAt(e.clientX));}}
      onPointerUp={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)){e.currentTarget.releasePointerCapture(e.pointerId);persist(ratioAt(e.clientX));}}}
      onDoubleClick={()=>persist(defaultAnswerRatio)}
      onKeyDown={e=>{
        const values:Record<string,number>={ArrowLeft:shown-2,ArrowRight:shown+2,Home:min,End:max,Enter:defaultAnswerRatio};
        if(e.key in values){e.preventDefault();persist(values[e.key]!);}
      }} />}
    <aside id={sideId} hidden={narrow && !mobileSide} className="research-side card" aria-label="会话与资料">{sidebar}</aside>
  </div>;
}
