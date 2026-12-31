import { useViewOnly } from "./view-only";
import { useCanvasRecovery } from "./WorkflowRecovery";
import styles from "./WorkflowCanvas.module.css";

export interface CanvasNotice {
  text: string;
  tone?: "bad";
}

/** How long a notice stands, in milliseconds: long enough to read what it
 * says, and a refusal longer than a confirmation. */
export const noticeTime = (text: string, tone?: "bad"): number => Math.max(tone === "bad" ? 5200 : 3200, text.length * 60);

/**
 * The canvas's transient status and its persistent lock pill. A transient
 * stands above the pill while locked, so the action its message names never
 * disappears for the notice's hold time.
 */
export function CanvasNotices({
  notice,
  locked,
  onUnlock,
}: {
  notice: CanvasNotice | null;
  locked: boolean;
  onUnlock: () => void;
}) {
  // A Viewer's lock is not theirs to lift: the corner chip says View only,
  // and the pill with its unlock is not drawn.
  const viewOnly = useViewOnly();
  // Once the page's card says that nothing is saved, a word of what was done
  // goes: beside the card it would say the opposite.
  const { stale } = useCanvasRecovery();
  const transient = notice && !(stale && notice.tone !== "bad") ? (
    <p className={styles.notice} role="status" data-tone={notice.tone} data-canvas-notice>
      {notice.text}
    </p>
  ) : null;
  const lockPill = locked && !viewOnly ? (
    <p className={styles.notice} role="status" data-canvas-notice={notice ? undefined : true} data-lock-pill>
      {/* One inline run inside the flex pill: a whitespace-only text
          node between flex items is not rendered, and the sentence once
          read "until youunlock.". */}
      <span>
        Canvas locked. Nothing moves or links until you{" "}
        <button type="button" className={styles.noticeAction} onClick={onUnlock} data-unlock>
          unlock
        </button>
        .
      </span>
    </p>
  ) : null;

  // The wrapper always mounts, so the pill's node (a live region holding
  // the unlock button) is never destroyed and re-announced at a transient's
  // boundary, and focus resting on unlock survives the notice.
  if (!transient && !lockPill) return null;
  return (
    <div className={styles.noticeStack} data-canvas-notice-stack>
      {transient}
      {lockPill}
    </div>
  );
}
