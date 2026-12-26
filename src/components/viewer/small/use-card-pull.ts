"use client";

import { useRef, type KeyboardEvent, type MouseEvent, type PointerEvent, type RefObject } from "react";
import { afterTap, landing, pullSpeed } from "./card-stops";

/** A press that moved less than this is a tap. */
const TAP = 5;

/**
 * The handle of a card that rests at stops: it follows the finger between
 * them and lands at one, a tap steps up, and the arrow keys move one stop.
 * The published map's card and the map builder's on a phone are pulled by the
 * same hand, so they move alike. Answers with what the handle listens to.
 */
export function useCardPull({
  card,
  stops,
  at,
  first,
  go,
  stand,
  onPulled,
}: {
  card: RefObject<HTMLElement | null>;
  /** The heights it rests at, lowest first. */
  stops: readonly number[];
  /** The stop it rests at now. */
  at: number;
  /** The stop a tap at the top goes back to. */
  first: number;
  /** Rest at a stop; one past the end is the end. */
  go: (stop: number) => void;
  /** Stand at a height between the stops, under the finger. */
  stand: (height: number) => void;
  /** Told when a finger begins to carry the card, and when it lets go. */
  onPulled: (pulled: boolean) => void;
}) {
  const pull = useRef<{ y: number; height: number; moved: boolean; track: { y: number; t: number }[] } | null>(null);
  const pulled = useRef(false);

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (!e.isPrimary || e.button !== 0 || !card.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pulled.current = false;
    pull.current = {
      y: e.clientY,
      height: card.current.getBoundingClientRect().height,
      moved: false,
      track: [{ y: e.clientY, t: e.timeStamp }],
    };
  };
  const heightAt = (y: number) =>
    Math.max(stops[0], Math.min(stops[stops.length - 1], pull.current!.height + pull.current!.y - y));
  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const p = pull.current;
    if (!p || !e.isPrimary) return;
    p.track.push({ y: e.clientY, t: e.timeStamp });
    if (!p.moved && Math.abs(e.clientY - p.y) < TAP) return;
    if (!p.moved) onPulled(true);
    p.moved = true;
    pulled.current = true;
    stand(heightAt(e.clientY));
  };
  const letGo = (e: PointerEvent<HTMLButtonElement>) => {
    const p = pull.current;
    if (!p || !e.isPrimary) return;
    if (p.moved) {
      onPulled(false);
      const speed = e.type === "pointerup" ? pullSpeed(p.track, e.timeStamp) : 0;
      const end = e.type === "pointerup" ? e.clientY : p.track[p.track.length - 1].y;
      go(landing(stops, heightAt(end), speed));
    }
    pull.current = null;
  };

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: letGo,
    onPointerCancel: letGo,
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      go(at + (e.key === "ArrowUp" ? 1 : -1));
    },
    onClick: (e: MouseEvent) => {
      // The click a pull ends with is not a tap; a key's click has no press.
      if (pulled.current && e.detail > 0) return;
      go(afterTap(at, stops.length, first));
    },
  };
}
