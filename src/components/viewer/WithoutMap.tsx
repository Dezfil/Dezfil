"use client";

import { useRef, type ReactNode } from "react";
import { LogoMark } from "../LogoMark";
import { focusForNow } from "../ui/focus-for-now";
import { useGoneWithFocus } from "./gone-with-focus";
import type { MapRead } from "./map-read";
import { PublishedFailed } from "./PublishedFailed";
import { PublishedPaused } from "./PublishedPaused";
import styles from "./PublishedView.module.css";

/** The page while it has no map to show: it is being read, could not be, is
 * paused with all public access, or is not there, where `gone` stands. A
 * preview's card stays over all four. */
export function WithoutMap({ read, title = "This map didn’t load", gone, card, onAgain = nothing, onGone = nothing }: {
  read: Exclude<MapRead, { is: "ok" }>;
  /** What failed, where it is not the map's own read. */
  title?: string;
  gone?: ReactNode;
  card?: ReactNode;
  onAgain?: () => void;
  /** Told when the map takes the place of all this, and the focus was here. */
  onGone?: () => void;
}) {
  // It stays from one state to the next, and keeps the focus of a button
  // that was pressed and is gone.
  const place = useRef<HTMLDivElement>(null);
  useGoneWithFocus(place, onGone);
  const again = () => {
    if (place.current) focusForNow(place.current);
    onAgain();
  };
  return (
    <>
      <div ref={place} className={card ? styles.underCard : undefined}>
        {read.is === "loading" && (
          <div className={styles.splash}>
            <LogoMark size={30} motion="shimmer" />
            <span className={styles.splashText}>Loading map…</span>
          </div>
        )}
        {read.is === "failed" && <PublishedFailed title={title} line={read.says} onAgain={again} />}
        {/* The page was open when it was told: that is said at once too. */}
        {read.is === "paused" && <div role="alert"><PublishedPaused /></div>}
        {read.is === "gone" && <div role="alert">{gone}</div>}
      </div>
      {card && <div className={styles.aloneCard}>{card}</div>}
    </>
  );
}

const nothing = () => {};
