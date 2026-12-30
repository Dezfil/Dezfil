import { describe, expect, it } from "vitest";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import { LAYER_REASONS, layerReason } from "./failure-words";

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
    ["sql_rejected", "grey", CHANGED, false],
    ["invalid_request", "grey", CHANGED, false],
    ["catalogue_not_published", "grey", NOT_SHARED, false],
    ["render_cap_exceeded", "grey", TOO_LARGE, false],
    ["render_bytes_exceeded", "grey", TOO_LARGE, false],
    ["tiler_unavailable", "grey", TOO_LARGE, false],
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

/** Every sentence a reader can be given, whatever failed. */
it("names no placeholder, no setting, no query and nobody's duty", () => {
  for (const code of CODES) {
    const { says } = layerReason(code);
    expect(says, String(code)).not.toMatch(/[<>{}_`]|DEZFIL|\bSQL\b|\bquer(y|ies)\b|\badmin\b|\bsettings?\b|\binstance\b|\/api\//i);
    expect(says, String(code)).toMatch(/^[A-Z].*\.$/);
  }
});
