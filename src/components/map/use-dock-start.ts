"use client";

import { useEffect, useState } from "react";
import { CLEARANCE_GAP } from "./use-lift-clearance";

/** The timeline bar at its full width, as its stylesheet caps it. */
export const FULL_BAR = 680;
/** Daylight between the bar and the widget cards, as the stage's foot has it. */
export const CARDS_DAYLIGHT = 16;

/**
 * Where the free foot of a stage with widget cards begins beside a
 * lower-left legend, from the stage's left edge: past the legend and the
 * daylight that lets it stay on the ground, while the whole bar still fits
 * between there and the cards. Null when it does not fit: the foot then
 * begins at the stage's own inset and the legend stands above the bar.
 */
export function dockStart(
  stage: { left: number },
  legend: { right: number },
  cards: { left: number },
): number | null {
  const start = legend.right + CLEARANCE_GAP;
  return cards.left - CARDS_DAYLIGHT - start >= FULL_BAR
    ? Math.ceil(start - stage.left)
    : null;
}

/** `dockStart` measured live. The legend's extent across never depends on
 * whether it is lifted, so the answer cannot feed back into itself. */
export function useDockStart(
  dock: HTMLElement | null,
  legend: HTMLElement | null,
  cards: HTMLElement | null,
): number | null {
  const [start, setStart] = useState<number | null>(null);
  const stage = dock?.parentElement ?? null;

  useEffect(() => {
    if (!stage || !legend || !cards) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      setStart(
        dockStart(
          stage.getBoundingClientRect(),
          legend.getBoundingClientRect(),
          cards.getBoundingClientRect(),
        ),
      );
    };
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    queue();
    const ro = new ResizeObserver(queue);
    for (const el of [stage, legend, cards]) ro.observe(el);
    // Fullscreen glides the legend past the inspector, which no resize says.
    legend.addEventListener("transitionend", queue);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      ro.disconnect();
      legend.removeEventListener("transitionend", queue);
    };
  }, [stage, legend, cards]);

  return stage && legend && cards ? start : null;
}
