import type { DrawSelection } from "./draw-mode";
import type { DrawHint } from "./draw-words";
import styles from "./draw.module.css";

/** One line of drawing's words, with Delete where they are about a selected
 * shape. The box and its ground are the host's. */
export function DrawHintLine({
  hint,
  waits = null,
  onDelete,
}: {
  hint: DrawHint;
  /** Why nothing can be deleted now. */
  waits?: string | null;
  onDelete: (selection: DrawSelection) => void;
}) {
  const { name, text, extra, selected } = hint;
  return (
    <>
      <b>{name}</b> <span>{text}</span>
      {selected && (
        <>
          {" "}
          <button
            type="button"
            className={styles.pillDelete}
            disabled={waits !== null}
            data-hint={waits ?? undefined}
            data-hint-always={waits === null ? undefined : ""}
            onClick={() => onDelete(selected)}
          >
            Delete
          </button>
        </>
      )}
      {extra && (
        <>
          {" "}
          <span className={styles.pillFaint}>{extra}</span>
        </>
      )}
    </>
  );
}
