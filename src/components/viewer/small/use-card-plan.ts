"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { FitPadding } from "@/lib/fit-camera";
import type { SmallShape } from "../small-screen";
import { pageOf } from "./page-of";
import { CARD_MARGIN, CREDIT_FOOT, CREDIT_GAP, EDGE, cardPlan, notesUnder } from "./card-stops";

/** The stops, the one a visit begins at, whether the highest lies over the
 * buttons, whether they stand so wide that the credit meets them there, and
 * the height of the notes where they go under the buttons. */
interface Rests {
  stops: number[];
  first: number;
  over: boolean;
  meets: boolean;
  notes: number | null;
}

interface Parts {
  name: HTMLElement;
  controls: HTMLElement;
  card: HTMLElement | null;
  strip: HTMLElement | null;
  list: HTMLElement | null;
  credit: HTMLElement;
}

/** Reads the parts, lays the buttons out, and answers with the card's stops
 * and what the page covers of its map as it opens. Where the name ends and
 * how many rows the buttons take is written on the page's root, where the
 * canvas' own notices read it too. */
function layOut(root: HTMLElement, parts: Parts, shape: SmallShape, buttons: number): Rests & { covered: FitPadding } {
  const frame = root.getBoundingClientRect();
  const nameBottom = parts.name.getBoundingClientRect().bottom - frame.top;
  const credit = parts.credit.offsetHeight;
  const { stops, first, over, rows } = cardPlan({
    shape,
    frame: frame.height,
    nameBottom,
    credit,
    buttons,
    strip: parts.strip?.offsetHeight ?? 0,
    list: parts.list?.offsetHeight ?? 0,
  });
  root.style.setProperty("--viewer-name-bottom", `${nameBottom}px`);
  root.style.setProperty("--viewer-button-rows", String(rows));

  // A wide screen has room to keep the data clear of the buttons too. On a
  // tall one they lie over it, or a sixth of its width would go.
  const side = shape === "side";
  const { right: buttonsEnd, bottom: buttonsFoot } = parts.controls.getBoundingClientRect();
  const cardLeft = side && parts.card ? parts.card.getBoundingClientRect().left : null;
  const foot = side || stops.length === 0 ? CREDIT_FOOT : CARD_MARGIN + stops[first] + CREDIT_GAP;
  return {
    stops,
    first,
    over,
    meets: buttonsEnd > parts.credit.getBoundingClientRect().left,
    notes: notesUnder({ beside: (cardLeft ?? frame.right) - EDGE - buttonsEnd, under: frame.bottom - foot - credit - buttonsFoot }),
    covered: {
      top: nameBottom,
      bottom: foot + credit,
      left: side ? buttonsEnd - frame.left : 0,
      right: cardLeft === null ? 0 : frame.right - cardLeft,
    },
  };
}

/**
 * The card's stops, kept as the page is resized or turned and as its parts
 * come to their size: a face that loads late, a widget that answers later.
 * Hands out the refs of the parts it reads.
 */
export function useCardPlan({
  shape,
  buttons,
  holds,
  onCovered,
}: {
  shape: SmallShape;
  buttons: number;
  /** What the card holds: other parts are read when it changes. */
  holds: string;
  onCovered: (covered: FitPadding | null) => void;
}) {
  const nameRef = useRef<HTMLElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const creditRef = useRef<HTMLDivElement>(null);
  const [rests, setRests] = useState<Rests>({ stops: [], first: 0, over: false, meets: false, notes: null });

  useLayoutEffect(() => {
    const root = pageOf(nameRef.current);
    const [name, controls, credit] = [nameRef.current, controlsRef.current, creditRef.current];
    if (!root || !name || !controls || !credit) return;
    const parts = { name, controls, credit, card: cardRef.current, strip: stripRef.current, list: listRef.current };
    const measure = () => {
      const { covered, ...next } = layOut(root, parts, shape, buttons);
      setRests((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
      onCovered(covered);
    };
    measure();
    let frame = 0;
    const seen = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    for (const part of [root, name, controls, credit, parts.strip, parts.list]) if (part) seen.observe(part);
    return () => {
      cancelAnimationFrame(frame);
      seen.disconnect();
    };
  }, [shape, buttons, holds, onCovered]);

  // Leaving the small layout leaves none of its measures behind.
  useLayoutEffect(() => {
    const root = pageOf(nameRef.current);
    return () => {
      onCovered(null);
      root?.style.removeProperty("--viewer-name-bottom");
      root?.style.removeProperty("--viewer-button-rows");
    };
  }, [onCovered]);

  return { ...rests, nameRef, controlsRef, cardRef, stripRef, listRef, creditRef };
}
