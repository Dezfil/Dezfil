"use client";

import { use, useRef } from "react";
import { XIcon } from "../ui/icons";
import type { HoverInfo, PinnedPopup } from "./canvas-pointer";
import type { FieldRow } from "./popup-card";
import { usePopupInFrame } from "./popup-in-frame";
import { useScrollByKeyboard } from "./scroll-by-keyboard";
import { TooltipsShown } from "./tooltips";
import styles from "./MapCanvas.module.css";

/** The canvas's feature read-outs, out of the map monolith
 * (the at-touch decomposition slice): the follow-the-pointer tooltip
 * and the pinned pop-up share one row presentation; the pop-up says first
 * whose fields they are, and adds a drawn close — the glyph class is banned
 * in chrome. */

/** A row stays on one line; a value cut there is whole in its title. */
function Rows({ rows }: { rows: FieldRow[] }) {
  return (
    <>
      {rows.map(([field, words, text]) => (
        <div key={field} className={styles.tipRow}>
          <span className={styles.tipKey}>{words}</span>
          <span className={styles.tipVal} title={text}>{text}</span>
        </div>
      ))}
    </>
  );
}

export function MapTooltip({ hover }: { hover: HoverInfo | null }) {
  const shown = use(TooltipsShown);
  if (!hover || !shown) return null;
  return (
    <div
      className={styles.tooltip}
      data-map-tooltip
      style={{ left: hover.x + 14, top: hover.y + 14 }}
    >
      <Rows rows={hover.entries} />
    </div>
  );
}

export function MapPopup({
  pinned,
  onClose,
}: {
  pinned: Pick<PinnedPopup, "x" | "y" | "card"> | null;
  onClose: () => void;
}) {
  const card = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  usePopupInFrame(card, pinned);
  useScrollByKeyboard(body, pinned?.card);
  if (!pinned) return null;
  const { layer, title, rows } = pinned.card;
  return (
    <div ref={card} className={styles.popup} role="group" aria-label={title} data-on-map="" style={{ left: pinned.x, top: pinned.y }}>
      <div ref={body} className={styles.popupBody}>
        <div className={styles.popupHead}>
          {layer !== null && <p className={styles.popupLayer}>{layer}</p>}
          <p className={styles.popupTitle}>{title}</p>
        </div>
        {rows.length > 0 && (
          <div className={styles.popupRows}>
            <Rows rows={rows} />
          </div>
        )}
      </div>
      <button
        className={styles.popupClose}
        onClick={onClose}
        aria-label="Close pop-up"
      >
        <XIcon />
      </button>
    </div>
  );
}
