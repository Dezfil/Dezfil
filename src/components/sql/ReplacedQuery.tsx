import { useCallback, useRef, useState } from "react";
import block from "./ResultsBlock.module.css";
import styles from "./SqlConsole.module.css";

/** Somebody's own text: neither empty nor the one the page wrote. */
export const isOwn = (text: string, seed: string | null): boolean => text.trim() !== "" && text !== seed;

export interface ReplacedQuery {
  text: string;
  seed: string | null;
  words: string;
}

/**
 * The query that the page put another text in the place of, until the next
 * edit. The editor's own undo has it too, on keys that a phone does not have.
 * What the page itself had put there, and nobody touched, is no loss.
 */
export function useReplacedQuery() {
  const [replaced, setReplaced] = useState<ReplacedQuery | null>(null);
  const placed = useRef<string | null>(null);
  /** Another text took the place of this one. */
  const note = useCallback((old: { text: string; seed: string | null }, text: string) => {
    const lost = isOwn(old.text, old.seed) && old.text !== text && old.text !== placed.current;
    placed.current = text;
    setReplaced(lost ? { ...old, words: text === "" ? "Your query was cleared." : "Your query was replaced." } : null);
  }, []);
  /** An edit, or the query is back: from now on it is somebody's own again. */
  const forget = useCallback(() => setReplaced(null), []);
  const givenBack = useCallback(() => {
    placed.current = null;
    setReplaced(null);
  }, []);
  return { replaced, note, forget, givenBack };
}

/** Says so where the reader is, with the way back. Always there, so that a
 * screen reader hears the words when they come. */
export function ReplacedLine({ replaced, onUndo }: { replaced: ReplacedQuery | null; onUndo: (old: ReplacedQuery) => void }) {
  return (
    <div className={block.line} role="status" data-replaced="" data-on={replaced !== null || undefined}>
      {replaced && (
        <span>
          {replaced.words}{" "}
          <button type="button" className={styles.linkBtn} onClick={() => onUndo(replaced)}>
            Undo
          </button>
        </span>
      )}
    </div>
  );
}
