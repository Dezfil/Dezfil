"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Button } from "../ui/Button";
import { EyeIcon } from "../ui/icons";
import bar from "../viewer/PublishedView.module.css";
import styles from "./MapPreview.module.css";

/** The card beside the map's name: what the person looks at, and the way
 * back. It wears the name's own card. */
export function PreviewCard({ words, holdsFocusRef, onWords, onBack }: {
  words: string;
  /** Whether the way back has the focus. The card moves as the page comes to
   * its map, and as a phone is turned, and the focus moves with it. */
  holdsFocusRef: RefObject<boolean>;
  /** Told what the card says, for whoever cannot see it. */
  onWords?: (words: string) => void;
  onBack: () => void;
}) {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (holdsFocusRef.current) back.current?.focus({ preventScroll: true });
  }, [holdsFocusRef]);
  useEffect(() => onWords?.(words), [onWords, words]);
  // Long names are cut in the card, and whole in the hint.
  const text = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const shown = text.current;
    if (!shown) return;
    const measure = () => setCut(shown.scrollHeight > shown.clientHeight + 1);
    const seen = new ResizeObserver(measure);
    seen.observe(shown);
    measure();
    return () => seen.disconnect();
  }, [words]);
  return (
    <div className={`${bar.titleBar} ${styles.card}`} data-preview-card>
      <EyeIcon />
      <span ref={text} className={styles.words} data-hint={cut ? words : undefined} data-hint-always={cut ? "" : undefined}>{words}</span>
      <Button
        ref={back}
        variant="primary"
        className={styles.back}
        onFocus={() => { holdsFocusRef.current = true; }}
        onBlur={() => { holdsFocusRef.current = false; }}
        onClick={onBack}
      >
        Back to editing
      </Button>
    </div>
  );
}
