"use client";

import { MAX_WIDGETS, WIDGET_KINDS } from "@/lib/widgets";
import { NotSavedMark } from "../../ui/StateCard";
import { WithMark } from "../unsaved/marks";
import type { Draft } from "../widget-editor/draft";
import styles from "../WidgetsTab.module.css";

/** A widget that is being written and is not on the map, while its editor is
 * closed: a row like the others, which opens it again. */
export function WidgetWaiting({ draft, full, onOpen }: { draft: Draft; full: boolean; onOpen: () => void }) {
  const kind = draft.type ? WIDGET_KINDS[draft.type] : "Widget";
  return (
    <div className={styles.row}>
      <button type="button" className={styles.rowHead} data-widget-waiting onClick={onOpen}>
        <span className={styles.name}>
          <WithMark mark={<NotSavedMark />}><strong>{draft.title.trim() || "New widget"}</strong></WithMark>
          <small>{kind}, {full ? `no room: the map has ${MAX_WIDGETS} widgets` : "not on the map yet"}</small>
        </span>
      </button>
    </div>
  );
}
