"use client";

import { useCallback, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { LogoMark } from "../LogoMark";
import { Button } from "./Button";
import { TechnicalDetail } from "./ErrorNote";
import { PlusIcon, SearchIcon, WarnIcon } from "./icons";
import { useStanding } from "./use-standing";
import styles from "./ListArea.module.css";

/** A list with nothing to show, and what its place says instead. */
export interface NothingShown {
  /** It is on its way, did not come, holds nothing, or has no match. */
  is: "loading" | "failed" | "empty" | "none";
  /** None while it loads: the sentence says it. */
  heading?: string;
  /** What was typed into the search. It ends the heading in quotes, cut to
   * the line, and is not read out: it changes with every letter. */
  typed?: string;
  /** None where the heading says it all. */
  sentence?: string;
  button?: { does: "add" | "all" | "again" | "clear"; says: string };
  /** The server's own words, for who opens them. */
  detail?: string | null;
}
export type ListShown = NothingShown | { is: "list" };

/** How long a list may take before its place says that it loads: a quick
 * answer never flashes a sign. */
const QUIET_MS = 300;

/**
 * The list's place on a list page: the list, or the one block that says why
 * there is none. The block hangs from one line under the toolbar, whatever
 * it says, so nothing jumps when one state turns into the next.
 *
 * Loading, empty and no match are said politely, in a place that stands from
 * the start; a failure is said at once. When the block goes and takes the
 * focus with it, the page's title has it next, or the search after a Clear.
 * When an empty list hides the heading's button and that had the focus, the
 * block's button has it, or the title where there is none.
 */
export function ListArea({
  shown,
  of,
  icon,
  title,
  search,
  busy,
  keep = false,
  onAdd,
  onAll,
  onAgain,
  onClear,
  children,
}: {
  shown: ListShown;
  /** Whose list it is, on a page with the project filter: with another
   * project picked, the quiet moment begins again. */
  of?: string;
  /** The page's own icon, the sign of an empty list. */
  icon?: ReactNode;
  title: RefObject<HTMLElement | null>;
  search?: RefObject<HTMLElement | null>;
  /** What the block adds is being made. */
  busy?: boolean;
  /** The list stays, with a row that is being written, and the block hangs
   * below it. */
  keep?: boolean;
  onAdd?: () => void;
  onAll?: () => void;
  onAgain: () => void;
  onClear?: () => void;
  /** The list, or what draws it when there is one. */
  children?: ReactNode | (() => ReactNode);
}) {
  // Whoever presses Try again has asked, and sees at once that it is on its way.
  const [asked, setAsked] = useState<{ of?: string } | null>(null);
  if (asked && (shown.is !== "loading" || asked.of !== of)) setAsked(null);
  const waited = useStanding(shown.is === "loading", QUIET_MS, of);
  const nothing = shown.is === "list" || (shown.is === "loading" && !waited && !asked) ? null : shown;

  const dropped = useRef(false);
  const onGone = useCallback(() => {
    dropped.current = true;
  }, []);
  // After the commit: React puts the focus back where it was before it. A
  // focus that stands somewhere by then was not dropped, or was given on.
  useLayoutEffect(() => {
    if (!dropped.current) return;
    dropped.current = false;
    const at = document.activeElement;
    if (!at?.isConnected || at === document.body) title.current?.focus();
  });

  // Before the browser finds the button out of sight and drops its focus.
  const own = useRef<HTMLButtonElement>(null);
  const empty = nothing?.is === "empty";
  useLayoutEffect(() => {
    if (empty && document.activeElement?.closest("[data-away]")) (own.current ?? title.current)?.focus();
  }, [empty, title]);

  // The focus moves with the press, since some browsers give none to a
  // button that is clicked, and then there is none to hand over.
  const press = {
    add: () => onAdd?.(),
    all: () => {
      title.current?.focus();
      onAll?.();
    },
    again: () => {
      title.current?.focus();
      setAsked({ of });
      onAgain();
    },
    clear: () => {
      onClear?.();
      search?.current?.focus();
    },
  };
  const button = nothing?.button;

  return (
    <div className={styles.area} data-list-shows={shown.is}>
      {(shown.is === "list" || keep) && (typeof children === "function" ? children() : children)}
      <div className={styles.block} data-on={nothing?.is} data-below={(nothing && keep) || undefined}>
        {nothing && (
          <span key={nothing.is} className={styles.sign} data-sign={nothing.is} aria-hidden>
            {nothing.is === "loading" ? <LogoMark size={40} motion="shimmer" tone="current" /> : nothing.is === "failed" ? <WarnIcon /> : nothing.is === "none" ? <SearchIcon /> : icon}
          </span>
        )}
        {/* No role of its own: a page's status line stays the only status. */}
        <div className={styles.words} aria-live="polite" aria-atomic>
          {nothing && nothing.is !== "failed" && <Words nothing={nothing} />}
        </div>
        {nothing?.is === "failed" && (
          <div className={styles.words} role="alert">
            <Words nothing={nothing} />
          </div>
        )}
        {nothing && (button || nothing.detail) && (
          <Controls key={`${nothing.is} ${button?.does}`} onGone={onGone}>
            {button && (
              <Button
                ref={own}
                variant={button.does === "add" ? "primary" : "secondary"}
                size={button.does === "add" ? "chrome" : "compact"}
                busy={button.does === "add" && busy}
                onClick={press[button.does]}
              >
                {button.does === "add" && !busy && <PlusIcon />}
                {button.says}
              </Button>
            )}
            {nothing.detail && <TechnicalDetail className={styles.detail} detail={nothing.detail} />}
          </Controls>
        )}
      </div>
    </div>
  );
}

function Words({ nothing: { heading, typed, sentence } }: { nothing: NothingShown }) {
  return (
    <>
      {heading !== undefined && (
        <h2 className={styles.heading} data-typed={typed !== undefined || undefined}>
          {typed === undefined ? (
            heading
          ) : (
            <>
              <span className={styles.lead}>{heading} </span>
              <span className={styles.typed} aria-hidden>
                “<span className={styles.cut}>{typed}</span>”
              </span>
            </>
          )}
        </h2>
      )}
      {sentence !== undefined && <p className={styles.sentence}>{sentence}</p>}
    </>
  );
}

/** What can be pressed in the block. It tells when it goes with the focus
 * inside, while the browser still knows. */
function Controls({ onGone, children }: { onGone: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const held = box.current;
    return () => {
      if (held?.contains(document.activeElement)) onGone();
    };
  }, [onGone]);
  return (
    <div ref={box} className={styles.controls}>
      {children}
    </div>
  );
}
