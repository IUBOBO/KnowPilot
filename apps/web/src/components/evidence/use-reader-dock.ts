import { useEffect, useRef, useState } from 'react';

/** A sidebar needs room in the content area after navigation, not just in the viewport. */
export function useReaderDock() {
  const workspaceRef = useRef<HTMLDivElement>(null);
  const [docked, setDocked] = useState(false);
  useEffect(() => {
    const element = workspaceRef.current;
    if (element === null) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) setDocked(entry.contentRect.width >= 960);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { workspaceRef, docked };
}
