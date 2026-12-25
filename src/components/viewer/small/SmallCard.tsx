"use client";

import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import { afterTap, landing, pullSpeed } from "./card-stops";
import { pageOf } from "./page-of";
import styles from "./SmallLayout.module.css";

/** A press that moved less than this is a tap. */
const TAP = 5;

/**
 * The card of a small page: a handle, the time strip, and the list that
 * scrolls under it. It rests at one of its stops. The handle follows the
 * finger between them, a tap steps up, and the arrow keys move one stop. A
 * card with a single stop has no handle.
 */
export function SmallCard({
  ref,
  side,
  stops,
  first,
  over,
  label,
  stripRef,
  strip,
  listRef,
  list,
}: {
  ref: RefObject<HTMLElement | null>;
  /** Whether it stands at the right, and not at the foot. */
  side: boolean;
  stops: readonly number[];
  /** The stop a visit begins at. */
  first: number;
  /** Whether it lies over the map's buttons at the highest stop. */
  over: boolean;
  label: string;
  stripRef: Ref<HTMLDivElement>;
  strip: ReactNode;
  listRef: Ref<HTMLDivElement>;
  list: ReactNode;
}) {
  const listId = useId();
  // Where the reader left the card; until then it is where a visit begins.
  const [left, setLeft] = useState<number | null>(null);
  const last = stops.length - 1;
  const at = Math.min(left ?? first, last);
  const atTop = at === last;

  const stand = (height: number | undefined) => {
    // The page carries the height: the credit rides on it as well.
    if (height !== undefined) pageOf(ref.current)?.style.setProperty("--viewer-card-height", `${height}px`);
  };
  useLayoutEffect(() => {
    stand(stops[at]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stops, at]);

  // A frame resized out of the small layout in the middle of a pull.
  useLayoutEffect(() => {
    const root = pageOf(ref.current);
    return () => {
      root?.removeAttribute("data-card-pulled");
      root?.style.removeProperty("--viewer-card-height");
    };
  }, [ref]);

  const go = (stop: number) => {
    const next = Math.max(0, Math.min(last, stop));
    setLeft(next);
    // A pull that ends where it began changes no state, and must still land.
    stand(stops[next]);
  };

  const pull = useRef<{ y: number; height: number; moved: boolean; track: { y: number; t: number }[] } | null>(null);
  const pulled = useRef(false);

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (!e.isPrimary || e.button !== 0 || !ref.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pulled.current = false;
    pull.current = {
      y: e.clientY,
      height: ref.current.getBoundingClientRect().height,
      moved: false,
      track: [{ y: e.clientY, t: e.timeStamp }],
    };
  };
  const heightAt = (y: number) => Math.max(stops[0], Math.min(stops[last], pull.current!.height + pull.current!.y - y));
  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const p = pull.current;
    if (!p || !e.isPrimary) return;
    p.track.push({ y: e.clientY, t: e.timeStamp });
    if (!p.moved && Math.abs(e.clientY - p.y) < TAP) return;
    p.moved = true;
    pulled.current = true;
    pageOf(ref.current)?.setAttribute("data-card-pulled", "");
    stand(heightAt(e.clientY));
  };
  const letGo = (e: PointerEvent<HTMLButtonElement>) => {
    const p = pull.current;
    if (!p || !e.isPrimary) return;
    pageOf(ref.current)?.removeAttribute("data-card-pulled");
    if (p.moved) {
      const speed = e.type === "pointerup" ? pullSpeed(p.track, e.timeStamp) : 0;
      const end = e.type === "pointerup" ? e.clientY : p.track[p.track.length - 1].y;
      go(landing(stops, heightAt(end), speed));
    }
    pull.current = null;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    go(at + (e.key === "ArrowUp" ? 1 : -1));
  };

  // Tab reaches what the lowest stop hides: the card comes up to show it.
  const onListFocus = (e: FocusEvent) => {
    if (at === 0 && last > 0 && e.target.matches(":focus-visible")) go(1);
  };

  return (
    <section
      ref={ref}
      className={styles.card}
      aria-label={label}
      data-viewer-card
      data-side={side || undefined}
      data-stop={at}
      data-over-buttons={(over && atTop) || undefined}
      data-stops={stops.length}
      data-ready={stops.length > 0 || undefined}
    >
      {last > 0 && (
        <button
          type="button"
          className={styles.handle}
          aria-label={atTop ? "Show less" : "Show more"}
          aria-expanded={atTop || at > first}
          aria-controls={list ? listId : undefined}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={letGo}
          onPointerCancel={letGo}
          onKeyDown={onKeyDown}
          onClick={(e) => {
            // The click a pull ends with is not a tap; a key's click has no press.
            if (pulled.current && e.detail > 0) return;
            go(afterTap(at, stops.length, first));
          }}
        />
      )}
      {strip && (
        <div ref={stripRef} className={styles.strip} data-alone={!list || undefined}>
          {strip}
        </div>
      )}
      {list && (
        <div id={listId} className={styles.list} data-viewer-list onFocus={onListFocus}>
          <div ref={listRef}>{list}</div>
        </div>
      )}
    </section>
  );
}
