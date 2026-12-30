"use client";

import { Spinner } from "../Spinner";
import { Button } from "../ui/Button";
import { BroomIcon } from "../ui/icons";
import { useCutWords } from "../ui/use-cut-words";
import { EditorKeys } from "./EditorKeys";
import { SnippetsMenu } from "./SnippetsMenu";
import type { SnippetContext } from "./sql-snippets";
import { useOnMac } from "./use-on-mac";
import styles from "./EditorBar.module.css";

/**
 * The bar under the editor: one row at every width, with what starts and
 * clears a query on the left, what the page has to say after it, and the Run
 * button at the right end, where it stays. The bar follows its own width,
 * which the lists and the assistant beside it take from the window.
 */
export function EditorBar({
  snippets,
  onSnippet,
  onClear,
  says,
  edited,
  running,
  selecting,
  onRun,
  onCancel,
}: {
  snippets: SnippetContext;
  onSnippet: (sql: string) => void;
  onClear: () => void;
  /** What the page has to say; empty for nothing. */
  says: string;
  /** The text is no longer the one the page wrote. */
  edited: boolean;
  running: boolean;
  /** Something is selected, and would run alone. */
  selecting: boolean;
  onRun: () => void;
  onCancel: () => void;
}) {
  const mac = useOnMac();
  const said = running ? "Running…" : says;
  const [words, cut] = useCutWords([said]);
  return (
    <div className={styles.host}>
      <div className={styles.bar}>
        <SnippetsMenu context={snippets} onPick={onSnippet} />
        <Button variant="quiet" className={styles.clear} aria-label="Clear" data-hint="Clear the editor" onClick={onClear}>
          <BroomIcon />
          <span>Clear</span>
        </Button>
        <span className={styles.status} role="status">
          {running && <Spinner />}
          {/* Cut to the room there is: then pointing at it, or the Tab key,
              shows the whole. */}
          <span ref={words} className={styles.words} tabIndex={cut ? 0 : undefined} data-hint={cut ? said : undefined} data-hint-always={cut ? "" : undefined}>
            {said}
          </span>
        </span>
        {edited && <span className={styles.edited}>edited</span>}
        <EditorKeys />
        <button
          type="button"
          className={styles.run}
          data-cancel={running || undefined}
          aria-keyshortcuts={running || mac === null ? undefined : mac ? "Meta+Enter" : "Control+Enter"}
          onClick={running ? onCancel : onRun}
        >
          {running ? "Cancel" : selecting ? "Run selection" : "Run query"}
          {!running && mac !== null && (
            <span className={styles.runKeys} aria-hidden="true">
              {mac ? "⌘" : "Ctrl"} Enter
            </span>
          )}
        </button>
      </div>
    </div>
  );
}
