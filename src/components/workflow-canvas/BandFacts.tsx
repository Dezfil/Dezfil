import { noun } from "@/lib/counted";
import { formatCount } from "../api";
import styles from "./ResultsBand.module.css";

/** How much the table in the results band holds. */
export function BandFacts({ rowCount, columns }: { rowCount: number; columns: number }) {
  return (
    <span className={styles.facts} data-band-facts data-rows={rowCount} data-columns={columns}>
      <span>
        <b>{formatCount(rowCount)}</b> {noun(rowCount, "row")}
      </span>
      <span>
        <b>{columns}</b> {noun(columns, "column")}
      </span>
    </span>
  );
}
