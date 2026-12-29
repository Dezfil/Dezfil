import type { AreaLine } from "./area-line";
import { FieldMessage } from "./ui/Field";
import styles from "./QueryAreaLine.module.css";

/** The line under Query Area: how much is chosen, of how much. */
export function QueryAreaLine({ line, from }: {
  line: AreaLine;
  /** The table a picked feature is from. */
  from?: string;
}) {
  const label = from ? `Feature from ${from}` : "Selected area";
  // A sentence instead of a number is no value of the label beside it.
  const sentence = line.said !== "";
  return (
    <div className={styles.line} data-area-line>
      <div className={styles.chip} data-over={line.problem !== null || undefined}>
        {sentence ? null : <span data-hint={from && label} data-hint-always={from && ""}>{label}</span>}
        <b>{line.value}</b>
      </div>
      <FieldMessage id="query-area-problem" polite data-tone="warn">{line.problem}</FieldMessage>
      <span className={styles.said} aria-live="polite">{line.said}</span>
    </div>
  );
}
