import { saidOf } from "@/lib/query/plain-engine";
import { failureProse } from "../widgets/dashboard-state";

/**
 * How a layer's failed render reads in the shipped failure note.
 *
 * A reference the reader cannot reach fails with the resource diagnostic,
 * the product's own sentence: the dataset's name as written, and that it is
 * not available to them. It says what to fix and nothing about whether the
 * dataset exists or whose it is, so it leads the note as written. To the
 * person whose table it would be the refusal says that it does not exist,
 * and the note says what helps. Every other refusal says to an author what is
 * wrong and what helps, with the engine's own text one click deeper, and to a
 * reader, who can mend nothing, only that the layer cannot be drawn. Two
 * failures come without a sentence of their own, so the catalogue's line
 * leads and what the server said of them is under it.
 */

/** A failure that was stored before says "dataset". */
const UNAVAILABLE = /^The (?:table|dataset) "[^"\n]+" is not available to you\.$/;

export interface LayerFailure {
  code: string;
  message: string;
}

/** The diagnostic's sentence, when this failure is the diagnostic. */
export function datasetUnavailable(failure: LayerFailure | null): string | null {
  return failure && failure.code === "sql_error" && UNAVAILABLE.test(failure.message)
    ? failure.message
    : null;
}

/** Whether a layer is not drawn because it reads what this person may not.
 * That is no fault of the layer: everybody it is shared with sees it. */
export function layerUnavailable(render: { ok: boolean; error?: LayerFailure | null } | undefined): boolean {
  return !!render && !render.ok && datasetUnavailable(render.error ?? null) !== null;
}

/** The dataset such a layer reads, as its query writes it. */
export function unavailableDataset(failure: LayerFailure | null): string | null {
  return datasetUnavailable(failure)?.match(/"([^"]+)"/)?.[1] ?? null;
}

/** The table a layer reads and that is gone, as its query writes it. */
export function missingTable(failure: LayerFailure | null): string | null {
  return failure?.code === "table_missing" ? /^The table "([^"\n]+)" does not exist\.$/.exec(failure.message)?.[1] ?? null : null;
}

/** What a layer says for itself where it cannot be drawn as it is set up. Such
 * a refusal is the product's own, and to an author it says what to do. */
const SET_UP = "This layer cannot be drawn as it is set up.";

/** Failures whose message is a program's or says nothing of the case. */
const WITHOUT_A_SENTENCE = new Set(["tile_build_failed", "internal"]);

const FOR_WANT_OF_ROOM = new Set(["tile_build_too_large", "storage_full", "storage_exhausted"]);
/** Whether the layer is as it should be and only lacks room on the server. */
export const lacksRoom = (failure: LayerFailure | null): boolean => failure !== null && FOR_WANT_OF_ROOM.has(failure.code);

export function layerFailureCopy(
  failure: LayerFailure | null,
  audience: "author" | "reader",
): { message: string; detail: string | null } {
  const unavailable = datasetUnavailable(failure);
  if (unavailable) return { message: unavailable, detail: null };
  const gone = missingTable(failure);
  if (gone) {
    const help = audience === "author" ? " Import it again under this name, or change the layer’s query." : "";
    return { message: `The table “${gone}” is gone.${help}`, detail: null };
  }
  if (failure?.code === "invalid_request") return { message: (audience === "author" && failure.message) || SET_UP, detail: null };
  if (failure?.code === "sql_error" && audience === "reader") return { message: SET_UP, detail: null };
  if (failure?.message && audience === "author" && !WITHOUT_A_SENTENCE.has(failure.code)) return saidOf(failure.message);
  const detail = audience === "author" ? (failure?.message || null) : null;
  const why = detail && failure?.code === "tile_build_failed" ? " Technical detail says why." : "";
  return { message: `${failureProse(failure, "reader")}${why}`, detail };
}
