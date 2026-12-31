"use client";

import { useState } from "react";
import { ErrorNote } from "../../ui/ErrorNote";
import { LockIcon } from "../../ui/icons";
import { StateBlock } from "../../ui/StateCard";
import { lacksRoom, layerFailureCopy, unavailableDataset } from "../layer-failure";
import { useUnsavedMap } from "../unsaved/marks";

/**
 * The style panel's failure presentation, extracted from the panel per
 * the decomposition habit.
 *
 * The errored-render note is the documented carve-out's face — the one
 * surface where raw engine text reaches an author — and the engine text
 * rides behind the note's disclosure rather than inline: the lead
 * sentence is the catalogue's, the diagnostic is one click deeper. The
 * note carries no dismiss because it states a standing condition, not an
 * event: it clears when the layer's SQL renders again, and the remedy
 * lives in the layer's source editor. Only where the server lacks room is
 * the remedy elsewhere, so there it can be tried again. A dataset the
 * author may not see is no error: the layer is as it should be for
 * everybody it is shared with, so it says that, calmly, and whom to ask.
 *
 * A channel failure (a classify or scale write the server rejected)
 * describes a completed attempt, so it dismisses.
 */
export function PanelFailureNotes({
  renderError,
  onRetry,
  channelError,
  onDismissChannelError,
}: {
  renderError: { code: string; message: string } | null;
  /** Asks for the layer once more. */
  onRetry?: () => Promise<void>;
  channelError: string | null;
  onDismissChannelError: () => void;
}) {
  const [trying, setTrying] = useState(false);
  const tryAgain = () => { setTrying(true); void onRetry?.().finally(() => setTrying(false)); };
  const { ask } = useUnsavedMap();
  const dataset = unavailableDataset(renderError);
  const copy = renderError && !dataset ? layerFailureCopy(renderError, "author") : null;
  return (
    <>
      {dataset && (
        <StateBlock data-layer-unavailable icon={<LockIcon />} title="You don’t see this layer"
          text={`It reads ${dataset}, which is not available to you. You can still change its colors and sizes.${ask ? ` ${ask}` : ""}`} />
      )}
      {copy && (
        <ErrorNote
          message={copy.message}
          detail={copy.detail}
          onRetry={onRetry && lacksRoom(renderError) && !trying ? tryAgain : undefined}
          data-render-error
        >
          {trying ? <span>Trying again…</span> : null}
        </ErrorNote>
      )}
      {channelError && (
        <ErrorNote
          message={channelError}
          onDismiss={onDismissChannelError}
        />
      )}
    </>
  );
}
