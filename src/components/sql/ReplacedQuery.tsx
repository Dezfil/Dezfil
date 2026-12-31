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
 * What the page itself had put there, and nobody touched, is no loss: as one
 * such text follows another, the query typed before them can still be had.
 */
export function useReplacedQuery() {
  const [replaced, setReplaced] = useState<ReplacedQuery | null>(null);
  const placed = useRef<string | null>(null);
  const standing = useRef<ReplacedQuery | null>(null);
  const stand = useCallback((next: ReplacedQuery | null) => {
    standing.current = next;
    setReplaced(next);
  }, []);
  /** The page puts another text in the place of this one. The editor reports
   * what `put` does as an edit, which it is not. */
  const replace = useCallback((old: { text: string; seed: string | null }, text: string, put: () => void) => {
    const lost = old.text === placed.current ? standing.current : isOwn(old.text, old.seed) ? old : null;
    put();
    placed.current = text;
    stand(lost && lost.text !== text
      ? { text: lost.text, seed: lost.seed, words: text === "" ? "Your query was cleared." : "Your query was replaced." }
      : null);
  }, [stand]);
  /** An edit, or the query is back: from now on it is somebody's own again. */
  const forget = useCallback(() => stand(null), [stand]);
  const givenBack = useCallback(() => {
    placed.current = null;
    stand(null);
  }, [stand]);
  /** The page is loaded again, with the text that `old` was replaced by. */
  const restore = useCallback((old: ReplacedQuery, text: string) => {
    placed.current = text;
    stand(old);
  }, [stand]);
  /** The query as it stands now, for what is written as the page goes. */
  const now = useCallback(() => standing.current, []);
  return { replaced, replace, forget, givenBack, restore, now };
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
