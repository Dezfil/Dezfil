"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Ref } from "react";
import styles from "./SmallLayout.module.css";

/**
 * The map's name on a small page: two lines of it, and the whole of it on a
 * tap where it is longer. The open name lies over what is under it, so that
 * nothing on the page moves.
 */
export function SmallName({ name, ref }: { name: string; ref?: Ref<HTMLElement> }) {
  const clamped = useRef<HTMLSpanElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(false);

  // Whether two lines hold it: asked of the clamped text, which stays laid
  // out under an open name.
  const measure = useCallback(() => {
    const text = clamped.current;
    if (text) setCut(text.scrollHeight > text.clientHeight + 1);
  }, []);
  useLayoutEffect(() => {
    measure();
    if (!clamped.current) return;
    const seen = new ResizeObserver(measure);
    seen.observe(clamped.current);
    void document.fonts?.ready?.then(measure);
    return () => seen.disconnect();
  }, [measure, name, cut]);

  const shown = open && cut;
  useEffect(() => {
    if (!shown) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!card.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Consumed: a preview must not close on the same press.
      e.preventDefault();
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [shown]);

  return (
    <header ref={ref} className={styles.name} data-open={shown || undefined}>
      <div ref={card} className={styles.nameCard}>
        <h1 className={styles.nameText}>
          {cut ? (
            <button type="button" className={styles.nameBox} aria-expanded={shown} onClick={() => setOpen(!shown)}>
              <span ref={clamped} className={styles.nameClamped} aria-hidden={shown || undefined}>
                {name}
              </span>
              {shown && <span className={styles.nameWhole}>{name}</span>}
            </button>
          ) : (
            <span className={styles.nameBox}>
              <span ref={clamped} className={styles.nameClamped}>
                {name}
              </span>
            </span>
          )}
        </h1>
      </div>
    </header>
  );
}
