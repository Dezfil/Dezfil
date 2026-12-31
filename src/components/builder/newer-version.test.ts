import { describe, expect, it } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { BuilderDrafts } from "./builder-drafts";
import { goesOnWith } from "./newer-version";

/** Whether a page with a change that failed goes on with the map as it was
 * read again: not over somebody else's work, though a move is no such work. */

const [WAS, IS, HERE, THERE] = ["a", "b", "c", "d"].map((letter) => letter.repeat(16));
const by = (sqlName: string) => ({ name: sqlName, sqlName });
const map = (editRevision: string, last: string) => ({ id: "m", layers: [], editRevision, lastChangedAt: `2026-12-31T10:00:00Z ${last}`, lastChangedBy: by(last) }) as unknown as MapWithLayers;
const drafts = { keepsAny: true, crossed: () => false } as unknown as BuilderDrafts;
const goes = (read: MapWithLayers) => goesOnWith(read, { drafts, known: map(WAS + HERE, "ada"), reader: "ada" });

describe("the map read again", () => {
  it.each<[string, string, string, boolean]>([
    ["as it was", WAS + HERE, "ada", true],
    ["changed by oneself", IS + HERE, "ada", true],
    ["changed by somebody else", IS + HERE, "pat", false],
    ["moved by somebody else", WAS + THERE, "pat", true],
    // Who changed it is not told: the last word is the move's.
    ["changed and moved, by oneself last", IS + THERE, "ada", false],
    ["changed and moved, by somebody else last", IS + THERE, "pat", false],
  ])("%s", (_, revision, last, on) => {
    expect(goes(map(revision, last))).toBe(on);
  });
});
