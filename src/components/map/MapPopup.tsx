"use client";

import { use, useRef, useState } from "react";
import { XIcon } from "../ui/icons";
import type { HoverInfo, PinnedPopup } from "./canvas-pointer";
import type { FieldRow, PopupCard } from "./popup-card";
import { usePopupInFrame } from "./popup-in-frame";
import { useScrollByKeyboard } from "./scroll-by-keyboard";
import { TooltipsShown } from "./tooltips";
import styles from "./MapCanvas.module.css";

/** The canvas's feature read-outs, out of the map monolith
 * (the at-touch decomposition slice): the follow-the-pointer tooltip
 * and the pinned pop-up share one row presentation; the pop-up says first
 * whose fields they are, and adds a drawn close — the glyph class is banned
 * in chrome. */

/** A row stays on one line under a mouse; a value cut there is whole in its
 * title. Without one it takes a few lines, and a tap shows the rest: in the
 * pop-up, which knows the values that are shown `whole`. */
function Rows({ rows, whole = [], onTap }: { rows: FieldRow[]; whole?: readonly string[]; onTap?: (field: string) => void }) {
  return (
    <>
      {rows.map(([field, words, text]) => (
        <div key={field} className={styles.tipRow}>
          <span className={styles.tipKey}>{words}</span>
          <span className={styles.tipVal} title={text} data-whole={whole.includes(field) ? "" : undefined} onClick={onTap && (() => onTap(field))}>{text}</span>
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
  // The values a tap has opened, for as long as the card says the same.
  const [opened, setOpened] = useState<{ card: PopupCard; fields: string[] } | null>(null);
  const whole = opened && opened.card === pinned?.card ? opened.fields : undefined;
  usePopupInFrame(card, pinned, whole);
  useScrollByKeyboard(body, pinned?.card);
  if (!pinned) return null;
  const { layer, title, rows } = pinned.card;
  const onTap = (field: string) => {
    // A press that marks some of a value's letters leaves it as it is.
    if (window.getSelection()?.type === "Range") return;
    const was = whole ?? [];
    setOpened({ card: pinned.card, fields: was.includes(field) ? was.filter((one) => one !== field) : [...was, field] });
  };
  return (
    <div ref={card} className={styles.popup} role="group" aria-label={title} data-on-map="" style={{ left: pinned.x, top: pinned.y }}>
      <div ref={body} className={styles.popupBody}>
        <div className={styles.popupHead}>
          {layer !== null && <p className={styles.popupLayer}>{layer}</p>}
          <p className={styles.popupTitle}>{title}</p>
        </div>
        {rows.length > 0 && (
          <div className={styles.popupRows}>
            <Rows rows={rows} whole={whole} onTap={onTap} />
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
