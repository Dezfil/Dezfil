"use client";

import {
  useId,
  useLayoutEffect,
  useState,
  type FocusEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import { pageOf } from "./page-of";
import { useCardPull } from "./use-card-pull";
import styles from "./SmallLayout.module.css";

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

  const pull = useCardPull({
    card: ref,
    stops,
    at,
    first,
    go,
    stand,
    onPulled: (pulled) => pageOf(ref.current)?.toggleAttribute("data-card-pulled", pulled),
  });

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
          {...pull}
        />
      )}
      {strip && (
        <div ref={stripRef} className={styles.strip} data-alone={!list || undefined}>
          {strip}
        </div>
      )}
      {list && (
        <div id={listId} className={styles.list} data-viewer-list data-bar-stays onFocus={onListFocus}>
          <div ref={listRef}>{list}</div>
        </div>
      )}
    </section>
  );
}
