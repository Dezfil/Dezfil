import { useCallback, useState } from "react";
import { useAsync } from "@/components/ui/AsyncState";

/** "a", "a and b", "a, b and c". */
const listed = (names: string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/**
 * The datasets a map reads, by name, where it is published: a map can hold a layer somebody else
 * wrote (a copy, a map taken over), and that layer may read a dataset of the
 * person who publishes. The names are the ones the person would type, so
 * another owner's dataset carries that owner's name.
 */
export function SharedDatasets({ mapId, revision, className }: { mapId: string; revision: string; className: string }) {
  const { state } = useAsync<string[]>(
    useCallback(async () => {
      const response = await fetch(`/api/maps/${mapId}/dependencies`);
      if (!response.ok) throw new Error("unlisted");
      const { datasets } = (await response.json()) as { datasets: { qualifiedName: string }[] };
      return datasets.map((dataset) => dataset.qualifiedName);
    }, [mapId]),
    `${mapId}|${revision}`,
  );
  // The last answer stays while the next one is read.
  const [last, setLast] = useState<string[] | null>(null);
  if (state.status === "ready" && state.value !== last) setLast(state.value);
  if (state.status === "failed") {
    return <p className={className}>The datasets this map reads couldn&apos;t be listed.</p>;
  }
  const names = state.status === "ready" ? state.value : last;
  if (!names?.length) return null;
  return (
    <p className={className}>
      This map reads the {names.length === 1 ? "dataset" : "datasets"} {listed(names)}.
    </p>
  );
}
