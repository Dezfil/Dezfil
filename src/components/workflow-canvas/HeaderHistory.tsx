"use client";

import { offWords, type HistoryDirection } from "../builder/history-words";
import { IconButton } from "../ui/IconButton";
import { RedoIcon, UndoIcon } from "../ui/icons";
import type { HistoryChrome } from "./use-canvas-editing";
import { useViewOnly } from "./view-only";
import { WorkflowAssistantDoor, type WorkflowAssistant } from "./WorkflowAssistantHost";
import styles from "../WorkflowScreen.module.css";

/**
 * The workflow page's header group beside the theme toggle: Undo and Redo,
 * as the builder's are, then the assistant's door. The canvas tells the
 * screen what the two buttons read and takes the press. A Viewer's page
 * keeps the door alone: there is nothing of theirs to take back.
 */
export function HeaderHistory({
  history,
  assistant,
}: {
  history: HistoryChrome;
  assistant: WorkflowAssistant;
}) {
  const viewOnly = useViewOnly();
  if (viewOnly) {
    return (
      <span className={styles.history} data-history-chrome>
        <WorkflowAssistantDoor assistant={assistant} />
      </span>
    );
  }
  const off = history.off !== null || history.reason !== null;
  const says = (direction: HistoryDirection, word: string) => history.off ? offWords(direction, history.off) : history.reason ? `${word}: ${history.reason}` : word;
  return (
    <span className={styles.history} data-history-chrome>
      <IconButton
        className={styles.histBtn}
        tone="chrome"
        hint
        action={says("undo", "Undo")}
        shortcut={history.off ? undefined : "⌘Z / Ctrl+Z"}
        icon={<UndoIcon />}
        onPointerDown={() => history.seal()}
        onClick={() => history.press("undo")}
        disabled={!history.canUndo || off}
        data-undo
      />
      <IconButton
        className={styles.histBtn}
        tone="chrome"
        hint
        action={says("redo", "Redo")}
        shortcut={history.off ? undefined : "⇧⌘Z / Ctrl+Y"}
        icon={<RedoIcon />}
        onPointerDown={() => history.seal()}
        onClick={() => history.press("redo")}
        disabled={!history.canRedo || off}
        data-redo
      />
      <WorkflowAssistantDoor assistant={assistant} />
    </span>
  );
}
