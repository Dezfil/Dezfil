import { GEOMETRY_FORMAT_LABELS, type GeometryRecord } from "@/lib/geometry-evidence";
import { Spinner } from "./Spinner";
import styles from "./GeometryProvenance.module.css";

/** The recorded choice, never an inference from today's preview,
 * and its Change door (04): one word in the provenance line, given only
 * where the dataset's source is one the API accepts. */
export function GeometryProvenance({ record, onChange, busy = false }: { record?: GeometryRecord | null; onChange?: () => void; busy?: boolean }) {
  if (!record) return null;
  return (
    <span className={styles.record}>
      {" · Geometry: "}<b>{record.columns.join(", ")}</b>
      {" read as "}{GEOMETRY_FORMAT_LABELS[record.format]}
      {/* An assumed projection stands in the chip, once. */}
      {record.crs.stance !== "assumed" && <>, {record.crs.label}</>}
      {onChange && (
        <>
          {" · "}
          <button type="button" className={styles.door} onClick={onChange} aria-busy={busy || undefined} data-set-geometry-door="change">
            Change{busy && <Spinner size={10} />}
          </button>
        </>
      )}
    </span>
  );
}
