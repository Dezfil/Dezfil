import type { ReactNode } from "react";
import { LogoMark } from "../LogoMark";
import { Spinner } from "../Spinner";
import { Button } from "../ui/Button";
import { TechnicalDetail } from "../ui/ErrorNote";
import { WarnIcon } from "../ui/icons";
import styles from "./ResultsBlock.module.css";

/** The query is on its way and nothing else is there to look at. The line
 * under the editor says so to a screen reader. */
export function RunningBlock() {
  return (
    <div className={styles.block} data-running="">
      <span className={styles.sign}>
        <LogoMark size={36} motion="shimmer" />
      </span>
      <p className={styles.sentence}>Running your query…</p>
    </div>
  );
}

/** The line over the results on a phone, where the editor's bar is out of
 * sight: that the query runs, with the way to stop it, and what came of it. */
export function RunLine({ running, says, onCancel }: { running: boolean; says: string; onCancel: () => void }) {
  return (
    <div className={styles.line} data-on={running || says !== "" || undefined}>
      <span className={styles.words} role="status">
        {running ? <><Spinner /> Running…</> : says}
      </span>
      {running && <Button variant="danger" onClick={onCancel}>Cancel</Button>}
    </div>
  );
}

/** The query did run, and its result is more than the page can show: nothing
 * went wrong, so nothing is red. The button keeps the whole result. */
export function TooBigBlock({ detail, children }: { detail: string; children: ReactNode }) {
  return (
    <div className={styles.block}>
      <span className={styles.sign} data-tone="warn">
        <WarnIcon />
      </span>
      <div role="alert">
        <h2 className={styles.heading}>Too big to show here</h2>
        <p className={styles.sentence}>
          The query ran, but its first rows are over 32 MB together, or one value is over 2 MB. Select fewer rows or columns, or save it as a dataset to keep everything.
        </p>
      </div>
      <div className={styles.controls}>{children}</div>
      <TechnicalDetail detail={detail} className={styles.detail} />
    </div>
  );
}
