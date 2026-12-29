import { expect, it } from "vitest";
import { previewWords } from "./preview-words";

it.each([
  ["with nothing to add", { unsaved: false, missing: [] }, "Preview. This is what readers see."],
  ["over changes that are not stored", { unsaved: true, missing: [] }, "Preview. Your unsaved changes are not in it."],
  ["without a layer the person cannot read", { unsaved: false, missing: ["Neighbourhoods"] },
    "Preview. Neighbourhoods is not available to you, so it is missing here. Readers may see it."],
  ["without two", { unsaved: false, missing: ["Neighbourhoods", "Parks"] },
    "Preview. Neighbourhoods and Parks are not available to you, so they are missing here. Readers may see them."],
  ["without many, which are counted", { unsaved: false, missing: ["A", "B", "C", "D", "E"] },
    "Preview. A, B, C and 2 more are not available to you, so they are missing here. Readers may see them."],
  ["with both to say", { unsaved: true, missing: ["Parks"] },
    "Preview. Your unsaved changes are not in it. Parks is not available to you, so it is missing here. Readers may see it."],
  // Nobody can say what readers see before the map is there.
  ["before the map is read", { unsaved: false, missing: null }, "Preview."],
  ["before the map is read, over changes", { unsaved: true, missing: null }, "Preview. Your unsaved changes are not in it."],
])("the card %s", (_, facts, words) => {
  expect(previewWords(facts)).toBe(words);
});
