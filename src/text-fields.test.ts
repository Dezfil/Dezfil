import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { drawnByTheKit, textFields, type Escape } from "../test-support/text-fields";
import LISTED from "./text-fields.json";

/**
 * What a person types stays, or goes back on purpose. text-fields.json lists
 * every field that is typed in, with two answers a person can count on:
 *
 *   - `kept`: when what is typed is kept. "left" is saved as the field is
 *     left, "button" by a button of its own, "typing" a moment after the last
 *     letter; a "search" keeps nothing, and "shown" is there to be copied;
 *   - `escape`: what Escape does. It gives the last accepted value back, empties a
 *     search, ends a name edited in its place, or closes the open list the
 *     field stands in, and closes nothing else. A query, a message and a
 *     note keep their text.
 *
 * The list is compared both ways: a field it does not name fails, and so
 * does a row no field answers to any more. Escape is the kit's to handle
 * (src/components/ui/take-back.ts), so every field is drawn by the kit; the
 * note on a workflow is the one place with a rule of its own.
 */
interface Row { id: string; field: string; kept: string; escape: string }

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rows = LISTED as Row[];
const fields = textFields(ROOT);
const row = new Map(rows.map((each) => [each.id, each]));

const KEPT = ["left", "button", "typing", "button, typing", "search", "shown"];
/** What the list says of Escape, and what the code has to say for it. */
const SAID: Record<string, Escape> = {
  "old value": "old value",
  empties: "empties",
  "ends the edit": "ends the edit",
  "keeps the text": "keeps the text",
  "closes its list": "keeps the text",
  nothing: "nothing",
};
const NOTE = "src/components/workflow-canvas/NoteNode.tsx :: NoteEditor";

describe("the fields a person types in", () => {
  it("are read from the tree (the check is not vacuous)", () => {
    expect(fields.length).toBeGreaterThan(100);
  });

  it("are all in the list, and the list names no other", () => {
    expect(fields.map(({ id }) => id).filter((id) => !row.has(id))).toEqual([]);
    const drawn = new Set(fields.map(({ id }) => id));
    expect(rows.map(({ id }) => id).filter((id) => !drawn.has(id))).toEqual([]);
    expect(row.size).toBe(rows.length);
  });

  it("each say when what is typed is kept, and what Escape does", () => {
    expect(rows.filter(({ field, kept, escape }) => !field.trim() || !KEPT.includes(kept) || !(escape in SAID))).toEqual([]);
    expect(rows.filter(({ kept, escape }) => (kept === "shown") !== (escape === "nothing"))).toEqual([]);
  });

  it("are drawn by the kit, which knows Escape", () => {
    expect(fields.filter((field) => !drawnByTheKit(field)).map(({ id }) => id)).toEqual([NOTE]);
  });

  it("do with Escape what the list says", () => {
    const wrong = fields.filter(({ id }) => id !== NOTE)
      .map(({ id, escape }) => ({ id, says: SAID[row.get(id)?.escape ?? ""], does: escape }))
      .filter(({ says, does }) => says !== does);
    expect(wrong).toEqual([]);
  });

  // The Legend tab's three save as they are left and in no other way, so what
  // stood in them before the first letter is what the tab saved last.
  const BY_LEAVING_ALONE = "src/components/builder/LegendTab.tsx :: LegendEditor";

  it("say which value was accepted last, wherever one is saved while the field stands there", () => {
    const silent = fields.filter(({ id }) => id !== NOTE).filter(({ id, escape, saysAccepted }) => {
      const kept = row.get(id)?.kept ?? "";
      return escape === "old value" && (kept.includes("left") || kept.includes("typing")) && !saysAccepted;
    }).map(({ id }) => id).filter((id) => !id.startsWith(BY_LEAVING_ALONE));
    expect(silent).toEqual([]);
  });
});
