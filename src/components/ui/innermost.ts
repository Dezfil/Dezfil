import { useCallback, useEffect, useRef } from "react";

/** The open windows and floating panels, the innermost last. */
const open: object[] = [];

/**
 * Whether this window or panel is the innermost one open. They all listen for
 * Escape on the document, the outer one first, since it opened first: the
 * innermost alone may answer, or one press would close them together or the
 * wrong one.
 */
export function useInnermost(active: boolean): () => boolean {
  const self = useRef<object | null>(null);
  useEffect(() => {
    if (!active) return;
    const place = {};
    self.current = place;
    open.push(place);
    return () => {
      open.splice(open.indexOf(place), 1);
      self.current = null;
    };
  }, [active]);
  return useCallback(() => self.current !== null && open.at(-1) === self.current, []);
}
