import { columnTypeWords } from "@/lib/column-type-words";
import styles from "./ColumnKind.module.css";

/**
 * The kind of a column under or beside its name, in a plain word. The
 * database's own word is what one needs to write a query, so pointing at it
 * gives that, and a screen reader hears it after the plain one.
 */
export function ColumnKind({ type, className = "" }: { type: string; className?: string }) {
  const words = columnTypeWords(type);
  if (words === type) return <span className={`${styles.kind} ${className}`}>{type}</span>;
  return (
    <span className={`${styles.kind} ${className}`} data-hint={type} data-hint-always="">
      {words}
      <span className={styles.spoken}>, {type}</span>
    </span>
  );
}
