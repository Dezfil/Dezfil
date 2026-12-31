import type { ErrorCode } from "@/lib/api/errors";
import { HAPPENED } from "../what-happened";
import type { FailureWords } from "../widgets/dashboard-state";

/**
 * What the reader of a published map is told of a part that did not come.
 * Keyed on the failure's code alone: the server's own words are for whoever
 * works on the map or runs the server. A code that is not here, a new one
 * among them, reads as the last reason and never as the server's sentence.
 */
export interface Reason {
  /** Grey where the map stays as it is, red where something failed. */
  tone: "grey" | "red";
  says: string;
  /** Whether another try can end otherwise. */
  again: boolean;
}

/** The code does not say what became of the data, nor when: a query that
 * never worked has it too. */
const CHANGED: Reason = { tone: "grey", says: "Its data may have been changed or removed.", again: false };
const NOT_SHARED: Reason = { tone: "grey", says: "It needs data that this map does not share.", again: false };
const TOO_LARGE: Reason = { tone: "grey", says: "It has more data than this map can draw.", again: false };
/** Nor does this one say whether another try helps, so nothing is promised. */
const NOT_PREPARED: Reason = { tone: "red", says: "The server could not prepare it. Trying again may help.", again: true };
const TOO_LONG: Reason = { tone: "red", says: "It took too long. Try again in a moment.", again: true };
const FAULT: Reason = { tone: "red", says: HAPPENED.other, again: true };

/** Every reason for a layer, in the order in which a card lists them: those
 * that another try can help stand next to its button. */
export const LAYER_REASONS: readonly Reason[] = [CHANGED, NOT_SHARED, TOO_LARGE, NOT_PREPARED, TOO_LONG, FAULT];

const OF_LAYERS: Partial<Record<ErrorCode, Reason>> = {
  sql_error: CHANGED,
  table_missing: CHANGED,
  sql_rejected: CHANGED,
  // A drawing answers with it where the query gives no shapes.
  invalid_request: CHANGED,
  column_unavailable: CHANGED,
  widget_layer_missing: CHANGED,
  catalogue_not_published: NOT_SHARED,
  render_cap_exceeded: TOO_LARGE,
  render_bytes_exceeded: TOO_LARGE,
  tiler_unavailable: TOO_LARGE,
  query_result_too_large: TOO_LARGE,
  tile_build_too_large: TOO_LARGE,
  tile_build_failed: NOT_PREPARED,
  tile_build_timeout: TOO_LONG,
  query_timeout: TOO_LONG,
};

const reasonIn = (table: Partial<Record<string, Reason>>, code: string | undefined) =>
  code !== undefined && Object.hasOwn(table, code) ? table[code] : undefined;

/** Why a layer is not on the map. */
export const layerReason = (code: string | undefined): Reason => reasonIn(OF_LAYERS, code) ?? FAULT;

/** What only a chart can have too much of. */
const TOO_MANY: Reason = { tone: "grey", says: "This chart has more data than can be shown.", again: false };
/** The map was changed under the reader: what they picked is not on it now. */
const NO_LONGER_FITS: Reason = { tone: "grey", says: "This selection can no longer be applied. Clear it to continue.", again: false };
const BUSY: Reason = { tone: "red", says: HAPPENED.busy, again: true };

/** What a chart, or a reader's selection, can meet and a layer cannot: it is
 * asked for by itself. `network` is the page's own code, and `busy` and `slow` stand for an answer without the
 * server's own words, such as a proxy's page. */
const OF_QUESTIONS: Partial<Record<ErrorCode | "network" | "busy" | "slow", Reason>> = {
  network: { tone: "red", says: HAPPENED.silent, again: true },
  busy: BUSY,
  rate_limited: BUSY,
  published_maps_busy: BUSY,
  ingress_unavailable: BUSY,
  slow: { tone: "red", says: HAPPENED.slow, again: true },
  selection_incompatible: NO_LONGER_FITS,
  field_not_published: NO_LONGER_FITS,
};

const questionReason = (code: string | undefined): Reason => reasonIn(OF_QUESTIONS, code) ?? layerReason(code);

/** Why a chart, a number or a list has nothing to show. */
export const chartWords: FailureWords = (failure) => {
  const reason = questionReason(failure?.code);
  return reason === TOO_LARGE ? TOO_MANY : reason;
};

/** Why a layer stays drawn without the reader's selection. */
export const selectionWords: FailureWords = (failure) => questionReason(failure?.code);
