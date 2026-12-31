import { describe, expect, it } from "vitest";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import { NETWORK_FAILURE } from "../widgets/dashboard-state";
import { LAYER_REASONS, chartWords, layerReason, selectionWords } from "./failure-words";

/**
 * What a stranger is told of a part of a published map that did not come. The
 * server knows many more reasons than a reader can use, and says some of them
 * to its admin: none of that may reach the page.
 */

const CHANGED = "Its data may have been changed or removed.";
const NOT_SHARED = "It needs data that this map does not share.";
const TOO_LARGE = "It has more data than this map can draw.";
const NOT_PREPARED = "The server could not prepare it. Trying again may help.";
const TOO_LONG = "It took too long. Try again in a moment.";
const FAULT = "Something went wrong on the server. Try again in a moment.";

/** The codes a page can meet, and those no table knows. */
const CODES = [...Object.keys(ERROR_CATALOGUE), "query_failed", "constructor", "toString", "", undefined];

describe("why a layer is not on the map", () => {
  it.each([
    ["sql_error", "grey", CHANGED, false],
    ["table_missing", "grey", CHANGED, false],
    ["sql_rejected", "grey", CHANGED, false],
    ["invalid_request", "grey", CHANGED, false],
    ["catalogue_not_published", "grey", NOT_SHARED, false],
    ["render_cap_exceeded", "grey", TOO_LARGE, false],
    ["render_bytes_exceeded", "grey", TOO_LARGE, false],
    ["tiler_unavailable", "grey", TOO_LARGE, false],
    ["tile_build_too_large", "grey", TOO_LARGE, false],
    ["tile_build_failed", "red", NOT_PREPARED, true],
    ["query_timeout", "red", TOO_LONG, true],
    ["query_memory_exceeded", "red", FAULT, true],
    ["query_engine_ended", "red", FAULT, true],
    ["engine_memory_exceeded", "red", FAULT, true],
    ["storage_full", "red", FAULT, true],
    ["storage_exhausted", "red", FAULT, true],
    ["not_found", "red", FAULT, true],
    ["internal", "red", FAULT, true],
    ["a_code_from_a_later_server", "red", FAULT, true],
    ["constructor", "red", FAULT, true],
    [undefined, "red", FAULT, true],
  ])("%s", (code, tone, says, again) => {
    expect(layerReason(code)).toEqual({ tone, says, again });
  });

  it("is one of the six reasons for every code the server has", () => {
    const six = LAYER_REASONS.map(({ says }) => says);
    expect(six).toEqual([CHANGED, NOT_SHARED, TOO_LARGE, NOT_PREPARED, TOO_LONG, FAULT]);
    for (const code of CODES) expect(six, String(code)).toContain(layerReason(code).says);
  });
});

describe("why a chart or a selection has no answer", () => {
  const SILENT = "The server can’t be reached. Check your connection, then try again.", BUSY = "The server is busy. Try again in a moment.";
  const NO_LONGER = "This selection can no longer be applied. Clear it to continue.";
  it.each<[string, string, string, boolean]>([
    // The code, on a chart, on a layer under a selection, and whether to try again.
    ["sql_error", CHANGED, CHANGED, false],
    ["widget_layer_missing", CHANGED, CHANGED, false],
    ["catalogue_not_published", NOT_SHARED, NOT_SHARED, false],
    ["query_result_too_large", "This chart has more data than can be shown.", TOO_LARGE, false],
    ["render_cap_exceeded", "This chart has more data than can be shown.", TOO_LARGE, false],
    ["query_timeout", TOO_LONG, TOO_LONG, true],
    ["query_memory_exceeded", FAULT, FAULT, true],
    ["not_found", FAULT, FAULT, true],
    ["other", FAULT, FAULT, true],
    [NETWORK_FAILURE.code, SILENT, SILENT, true],
    ["rate_limited", BUSY, BUSY, true],
    ["published_maps_busy", BUSY, BUSY, true],
    ["busy", BUSY, BUSY, true],
    ["slow", "The server did not answer in time. Try again in a moment.", "The server did not answer in time. Try again in a moment.", true],
    ["selection_incompatible", NO_LONGER, NO_LONGER, false],
    ["field_not_published", NO_LONGER, NO_LONGER, false],
  ])("%s", (code, chart, selection, again) => {
    const failure = { code, message: "Raise DEZFIL_QUERY_MEMORY_MB." };
    expect(chartWords(failure)).toMatchObject({ says: chart, again });
    expect(selectionWords(failure)).toMatchObject({ says: selection, again });
  });

  it("is a fault of the server where nothing is known", () => {
    expect([chartWords(null), selectionWords(null)]).toEqual([layerReason(undefined), layerReason(undefined)]);
  });
});

/** Every sentence a reader can be given, whatever failed. */
it.each([
  ["a layer", layerReason],
  ["a chart", (code: string | undefined) => chartWords(code === undefined ? null : { code, message: "" })],
  ["a selection", (code: string | undefined) => selectionWords(code === undefined ? null : { code, message: "" })],
])("names no placeholder, no setting, no query and nobody's duty for %s", (_, reason) => {
  for (const code of CODES) {
    const { says } = reason(code);
    expect(says, String(code)).not.toMatch(/[<>{}_`]|DEZFIL|\bSQL\b|\bquer(y|ies)\b|\badmin\b|\bsettings?\b|\binstance\b|\/api\//i);
    expect(says, String(code)).toMatch(/^[A-Z].*\.$/);
  }
});
