import type { ReactNode } from "react";
import styles from "./WorkflowCanvas.module.css";

/** One of the node panel's parts under its name, with a line between it and
 * the part before: Inputs (Reads for a SQL step), Parameters, Output. */
export function PanelPart({ name, count, children }: { name: string; count?: number; children: ReactNode }) {
  return (
    <section className={styles.part} aria-label={name}>
      <h4 className={styles.partName}>
        {name}
        {count === undefined ? null : <span className={styles.cnt}>{count}</span>}
      </h4>
      {children}
    </section>
  );
}

/** The datasets a SQL step's query names. */
export function ReadsChips({ reads }: { reads: readonly string[] }) {
  return (
    <div className={styles.chips}>
      {reads.map((name) => (
        <span key={name} className={styles.chip}>
          {name}
        </span>
      ))}
    </div>
  );
}
