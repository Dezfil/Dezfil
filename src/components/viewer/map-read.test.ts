import { describe, expect, it } from "vitest";
import type { FailureFacts } from "../read-failure";
import { OPEN, READING, afterFailedRead, type MapRead } from "./map-read";

/** What a published page makes of a read of its map that failed, before it
 * has a map and once it has one. */

const facts = (status: number | null, code: string | null = null): FailureFacts => ({ status, code, words: "Raise DEZFIL_QUERY_MEMORY_MB." });
const failed = (says: string): MapRead => ({ is: "failed", says });
const FAULT = "Something went wrong on the server. Try again in a moment.", BUSY = "The server is busy. Try again in a moment.";

describe("a read of the map that failed", () => {
  it.each<[string, FailureFacts | undefined, MapRead]>([
    ["a fault of the server", facts(500, "internal"), failed(FAULT)],
    ["a code this page does not know", facts(422, "storage_full"), failed(FAULT)],
    ["a page in place of an answer", facts(200), failed(FAULT)],
    ["something that is no read at all", undefined, failed(FAULT)],
    ["no connection", facts(null), failed("The server can’t be reached. Check your connection, then try again.")],
    ["too many requests", facts(429, "rate_limited"), failed(BUSY)],
    ["too many maps at once", facts(503, "published_maps_busy"), failed(BUSY)],
    ["a proxy that waited in vain", facts(504), failed("The server did not answer in time. Try again in a moment.")],
    ["a pause of public access", facts(503, "public_access_paused"), { is: "paused" }],
    ["a map that is not there", facts(404, "not_found"), { is: "gone" }],
    ["a link that a front answers for", facts(404), { is: "gone" }],
  ])("is said for what it is: %s", (_, why, then) => {
    expect(afterFailedRead(READING, why, false)).toEqual(then);
  });

  it("leaves a map that is there, except where it is gone or paused", () => {
    expect([facts(500), facts(null), facts(429), facts(504), undefined].map((why) => afterFailedRead(OPEN, why, false))).toEqual(Array(5).fill(OPEN));
    expect(afterFailedRead(OPEN, facts(404), false)).toEqual({ is: "gone" });
    expect(afterFailedRead(OPEN, facts(503, "public_access_paused"), false)).toEqual({ is: "paused" });
  });

  it("asks who previews to sign in again, and nobody else", () => {
    expect(afterFailedRead(READING, facts(401, "authentication_required"), true)).toEqual(failed("Sign in again to preview this map."));
    expect(afterFailedRead(READING, facts(401), false)).toEqual(failed(FAULT));
    expect(afterFailedRead(OPEN, facts(401, "authentication_required"), true)).toBe(OPEN);
  });
});
