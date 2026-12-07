import { useEffect, useRef, useState } from "react";

/**
 * An element's content width, kept up to date, and whether it has been measured yet. Until it has,
 * the width is a stand-in, so anything that depends on the real layout (an entrance animation) can wait.
 */
export function useWidth<T extends HTMLElement>(standIn = 640) {
  const ref = useRef<T>(null);
  const [w, setW] = useState<number | null>(null);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w ?? standIn, w != null] as const;
}
