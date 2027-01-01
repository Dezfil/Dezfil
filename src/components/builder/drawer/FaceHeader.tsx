"use client";

import { useLayoutEffect, useRef } from "react";
import styles from "./FaceHeader.module.css";
import { BackIcon, XIcon } from "../../ui/icons";
import { OperationGlyph } from "../../ui/operation-icons";

/** The operation's mark and the group whose hue it wears: the drawing the
 * catalog already draws beside the same name (the two-tone set). */
export type FaceMark = { symbol: string; group: string };

/**
 * One header row per face of the drawer, and the assistant pane's: where a
 * face has somewhere to return to, the word *Tools* stands as the way
 * back, quiet and pressable behind its arrow, and the face's own name
 * follows it underlined and in the accent; where it has nowhere to return
 * to, the single segment is the face's own name. The dismissal sits at the
 * top right on both, a face's own action just before it.
 *
 * **A path, not a tab strip.** The look is the inspector strip's, the
 * semantics are not: only the return is a control, and the segment that
 * names where you are stays a heading, so nothing here claims to switch
 * sibling panels.
 *
 * The glyph before a tool's name is decoration, hidden from assistive
 * technology so the heading's accessible name stays the name alone. The
 * design round advised against it (its group hue beside the accent
 * title); it was chosen in the field, and the field round judges the pair.
 */
export function FaceHeader({
  title,
  mark,
  emblem,
  onBack,
  onDismiss,
  dismissLabel = "Close the drawer",
  drawerDismiss = true,
  actions,
}: {
  title: string;
  /** Present where the face names a tool: its glyph precedes the name. */
  mark?: FaceMark;
  /** The drawing of the button that brings this pane up, before its name in
   * a phone's card, where that button stands far from it. */
  emblem?: React.ReactNode;
  /** Present where the face has the tools list to return to. */
  onBack?: () => void;
  onDismiss: () => void;
  /** The dismiss control's accessible name — the assistant pane names
   * its own ("Close assistant"); drawer faces keep the default. */
  dismissLabel?: string;
  /** `data-drawer-dismiss` marks THE drawer's dismiss; the assistant
   * pane reuses this header but is not the drawer, and must not double
   * that hook (its mounted-while-closed close broke strict locators). */
  drawerDismiss?: boolean;
  /** A face's own header action, standing at the dismissal's weight just
   * before it (item 6: the assistant pane's clear control). */
  actions?: React.ReactNode;
}) {
  return (
    <div className={styles.head} data-face-head>
      {onBack && (
        <button
          type="button"
          className={styles.segment}
          data-face-back
          aria-label="Back to the tools"
          onClick={onBack}
        >
          <BackIcon />
          Tools
        </button>
      )}
      <h3 className={styles.current}>
        {emblem && <span className={styles.emblem} aria-hidden="true">{emblem}</span>}
        {mark && (
          <span
            className={styles.mark}
            data-face-glyph
            data-grp={mark.group}
            aria-hidden="true"
          >
            <OperationGlyph symbol={mark.symbol} />
          </span>
        )}
        <span className={styles.name} data-face-name>
          {title}
        </span>
      </h3>
      <div className={styles.ends} data-face-actions>
        {actions}
        <button
          type="button"
          className={styles.dismiss}
          data-drawer-dismiss={drawerDismiss ? "true" : undefined}
          aria-label={dismissLabel}
          onClick={onDismiss}
        >
          <XIcon />
        </button>
      </div>
    </div>
  );
}

/** The face's own scroll region, under its fixed header. Each face gives its
 * own a key, so that one opens at its top however far the last was scrolled.
 * With a `placeRef` it opens where it was left. */
export function FaceBody({ placeRef, children }: { placeRef?: React.RefObject<number>; children: React.ReactNode }) {
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const at = body.current;
    if (!at || !placeRef) return;
    at.scrollTop = placeRef.current;
    return () => { placeRef.current = at.scrollTop; };
  }, [placeRef]);
  return <div ref={body} className={styles.faceBody}>{children}</div>;
}
