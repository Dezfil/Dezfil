"use client";

import { ErrorNote } from "../ui/ErrorNote";
import {
  FAILURE_LANES,
  type FailureKey,
} from "./use-mutation-lane";
import type { LayerDataDownloadFailureView } from "./use-layer-data-downloads";
import { DownloadNotes, type ActiveDownloadNote } from "./DownloadNotes";

export function BuilderFailureNotes({
  failures,
  clearFailure,
  activeDownloads,
  downloadFailures,
}: {
  failures: Partial<Record<FailureKey, string>>;
  clearFailure: (key: FailureKey) => void;
  activeDownloads: ActiveDownloadNote[];
  downloadFailures: LayerDataDownloadFailureView[];
}) {
  // A save that failed says so over the map (MapStateCards).
  const mutationKeys = FAILURE_LANES.filter((lane) => lane !== "map" && failures[lane]);

  return (
    <>
      {mutationKeys.map((lane) => (
        <ErrorNote
          key={lane}
          message={failures[lane]}
          onDismiss={() => clearFailure(lane)}
          data-map-error
          data-lane={lane}
        />
      ))}
      <DownloadNotes activeDownloads={activeDownloads} downloadFailures={downloadFailures} />
    </>
  );
}
