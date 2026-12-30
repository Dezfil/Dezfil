"use client";

import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import { useScrollByKeyboard } from "../map/scroll-by-keyboard";
import { Button } from "../ui/Button";
import { StateBlock } from "../ui/StateCard";
import type { LayerTrouble } from "./layer-trouble";
import styles from "./PublishedView.module.css";

interface Props {
  /** Null while every layer is drawn, or on its way. */
  trouble: LayerTrouble | null;
  /** The reader's own try is under way. */
  trying: boolean;
  onTry: () => void;
  /** Told once the card, or its button, has gone and took the focus along. */
  onLeft: () => void;
}

/** The published viewer's card on the layers that it cannot draw. It stays
 * while the reader tries again, and goes when the layers come. */
export function FailedLayers({ trouble, onLeft, ...rest }: Props) {
  const dropped = useRef(false);
  const onGone = useCallback(() => { dropped.current = true; }, []);
  // After the commit: React puts the focus back where it was before it.
  useLayoutEffect(() => {
    if (!dropped.current) return;
    dropped.current = false;
    onLeft();
  });
  return trouble && <Card trouble={trouble} onGone={onGone} {...rest} />;
}

function Card({ trouble, trying, onTry, onGone }: { trouble: LayerTrouble; onGone: () => void } & Pick<Props, "trying" | "onTry">) {
  const card = useRef<HTMLDivElement>(null);
  useScrollByKeyboard(card, trouble);
  useGoneWithFocus(card, onGone);
  return (
    <div ref={card} className={styles.trouble} role="group" aria-label="Missing layers" data-layer-trouble>
      {trouble.entries.map(({ ids, tone, title, text }) => (
        <StateBlock key={text} tone={tone} title={title} text={text} data-layer-failed={ids.join(" ")} />
      ))}
      {trouble.again && <TryAgain trying={trying} onTry={onTry} onGone={onGone} />}
    </div>
  );
}

function TryAgain({ trying, onTry, onGone }: { onGone: () => void } & Pick<Props, "trying" | "onTry">) {
  const button = useRef<HTMLButtonElement>(null);
  useGoneWithFocus(button, onGone);
  return (
    <Button ref={button} className={styles.tryAgain} busy={trying} keepsFocus onClick={onTry} data-layer-retry>
      {trying ? "Trying again…" : "Try again"}
    </Button>
  );
}

/** Tells when an element goes with the focus in it, while the browser still
 * knows. */
function useGoneWithFocus(ref: RefObject<HTMLElement | null>, onGone: () => void) {
  useLayoutEffect(() => {
    const held = ref.current;
    return () => { if (held?.contains(document.activeElement)) onGone(); };
  }, [ref, onGone]);
}
