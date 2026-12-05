import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

export interface Choice { value: string; label: string; }

/** Keeps the submitted ID independent of the text used to filter candidates. */
export function SearchChoice({label, name, value, selectedLabel, options, query, onQuery, onSelect, placeholder, children, freeText = false}: {
  children?: ReactNode;
  freeText?: boolean;
  label: string; name?: string; value: string; selectedLabel: string; options: readonly Choice[];
  query: string; onQuery: (text: string) => void; onSelect: (value: string) => void; placeholder: string;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [flash, setFlash] = useState(false);
  const close = () => {setOpen(false); setActive(-1); if (!freeText) onQuery('');};
  const choose = (v: string) => {onSelect(v); close(); setFlash(true);};
  useEffect(() => { if (open && active >= 0) list.current?.children[active]?.scrollIntoView({block:'nearest'}); },[open,active]);
  function keys(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape' && open) {e.preventDefault(); e.stopPropagation(); close();}
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); setOpen(true);
      setActive(n => e.key === 'ArrowDown' ? Math.min(n+1,options.length-1) : n < 0 ? options.length-1 : Math.max(0,n-1));
    }
    if (e.key === 'Enter' && open) {
      const option = options[active];
      if (option) { e.preventDefault(); choose(option.value); }
      else if (freeText) close();
      else e.preventDefault();
    }
  }
  return <div className="kp-choice" data-open={open || undefined} data-chosen={flash || undefined}
      onAnimationEnd={event=>{if(event.target===input.current)setFlash(false);}}
      onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget)) close();}}>
    {name !== undefined && <input type="hidden" name={name} value={value} />}
    <label className="field"><span>{label}</span>
      <input ref={input} type="text" role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={open ? id : undefined}
        aria-activedescendant={open && options[active] ? id+'-'+active : undefined}
        autoComplete="off" value={open && !freeText ? query : selectedLabel} placeholder={placeholder}
        onFocus={()=>{setOpen(true); setFlash(false);}} onClick={()=>setOpen(true)}
        onChange={e=>{onQuery(e.target.value); setOpen(true); setActive(-1);}} onKeyDown={keys} />
    </label>
    {open && <ul id={id} ref={list} role="listbox" aria-label={label} className="kp-choice-list">
      {options.length === 0 && <li role="presentation" className="kp-choice-empty">没有匹配选项</li>}
      {options.map((option,i)=><li role="option" key={option.value} id={id+'-'+i} aria-selected={value===option.value}
        data-active={i===active || undefined} onPointerDown={e=>{if(e.button===0)e.preventDefault();}}
        onClick={()=>choose(option.value)}>{option.label}{value===option.value && <span aria-hidden="true">✓</span>}</li>)}
    </ul>}
    {open && children}
  </div>;
}
