import type { ReactNode } from "react";
import type { Callout } from "./node-panel-model";
import styles from "./WorkflowCanvas.module.css";

/** What the API reports about the node, at the top of its panel. */
export function NodeCallouts({ marks, children }: {
  marks: readonly Callout[];
  /** What can be done about an edit that waits for a run, under its values. */
  children?: ReactNode;
}) {
  return marks.map((c) => (
    <div key={c.key} className={styles.callout} data-tone={c.tone === "plain" ? undefined : c.tone} data-callout={c.key}>
      <b>{c.head}</b>
      {c.body ? ` ${c.body}` : null}
      {c.mono ? <span className={styles.mono}>{c.mono}</span> : null}
      {c.changes?.map((ch) => (
        <div key={ch.name} className={styles.changeRow}>
          <span>{ch.name}</span>
          <span className={styles.was}>{ch.was}</span>
          <span className={styles.now}>{ch.now}</span>
        </div>
      ))}
      {c.key === "edited" && children ? <div className={styles.calloutActions}>{children}</div> : null}
    </div>
  ));
}
