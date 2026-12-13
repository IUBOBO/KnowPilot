import { useEffect, useRef, useState } from 'react';

/** A sidebar needs room in the content area after navigation, not just in the viewport. */
export function useReaderDock(minWidth = 960) {
  const workspaceRef = useRef<HTMLDivElement>(null);
  const [docked, setDocked] = useState(false);
  useEffect(() => {
    const element = workspaceRef.current;
    if (element === null) return;
    const measure = () => {
      const rect = element.getBoundingClientRect();
      setDocked(window.innerWidth >= 1024 && window.innerHeight > 620 && rect.width >= minWidth);
      element.style.setProperty('--reader-available-height', `${Math.max(260, window.innerHeight - Math.max(80, rect.top) - 16)}px`);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, [minWidth]);
  return { workspaceRef, docked };
}
