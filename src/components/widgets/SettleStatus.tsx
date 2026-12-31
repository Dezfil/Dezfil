"use client";

import { useStageRoom } from "../map/use-stage-room";
import { ErrorNote } from "../ui/ErrorNote";
import { failureWords, type AnswerState, type FailureWords } from "./dashboard-state";
import styles from "./Widgets.module.css";

/**
 * The settle lane's truth surface, shared by the builder and the
 * published viewer. While a computed layer re-renders under a selection
 * the stage reads as applying; when the settle fails, the canonical
 * render is showing and this surface says so — the selection is visibly
 * unapplied (gate decision 1), named per layer, with a retry.
 * The builder's stage also says here that layers are loading while one of
 * them has drawn nothing yet.
 */
export function SettleStatus({
  states,
  layerNames,
  audience = "author",
  words = failureWords(audience),
  onRetry,
  layersLoading = false,
}: {
  states: Record<string, AnswerState>;
  layerNames: Record<string, string>;
  audience?: "author" | "reader";
  /** What it says of a failure, where the page has words of its own. */
  words?: FailureWords;
  onRetry: (layerId: string) => void;
  layersLoading?: boolean;
}) {
  const room = useStageRoom();
  const failed = Object.entries(states).filter(
    ([, s]) => s.status === "failed",
  );
  const busy = Object.values(states).some(
    (s) => s.status === "updating" || s.status === "loading",
  );
  if (failed.length === 0 && !busy && !layersLoading) return null;
  return (
    <div className={styles.settleStatus} data-settle-status ref={room.hold("settle")}>
      {failed.map(([id, s]) => {
        const { says, again } = words(s.error);
        return (
          <div key={id} className={styles.noteFloat} data-settle-failed={id}>
            <ErrorNote
              tone="warn"
              message={
                <>
                  Selection not applied to &ldquo;
                  {layerNames[id] ?? "this layer"}&rdquo;: {says}
                </>
              }
              onRetry={again ? () => onRetry(id) : undefined}
            />
          </div>
        );
      })}
      {/* Busy shows ALONGSIDE failures: with several settle layers one can
          be recomputing while another stays failed, and suppressing the
          in-flight marker would leave that layer's canonical render
          unexplained. */}
      {busy && (
        <div className={styles.settleBusy} data-settle-busy>
          Applying selection…
        </div>
      )}
      {layersLoading && (
        <div className={styles.settleBusy} role="status" data-layers-loading>
          Loading layers…
        </div>
      )}
    </div>
  );
}
