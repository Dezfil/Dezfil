import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NAME_TEXT, UNDER_TEXT } from "./name-room";

/**
 * No word on the canvas is smaller than 11 px on the screen: each style that
 * sets a size inside the zoomed canvas takes the larger of its own and the
 * least one, which the host gives in the canvas's units. The style sheets are
 * read, so a new word without it is found here.
 */

const read = (file: string) => readFileSync(`src/components/workflow-canvas/${file}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const GLOBAL = readFileSync("src/app/globals.css", "utf8");

/** Every rule that sets a type size, by its selectors. */
function sizes(sheet: string): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const [, selectors, body] of sheet.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    const size = /(?:^|;)\s*font-size:\s*([^;]+);/.exec(body)?.[1].trim();
    if (!size) continue;
    for (const one of selectors.split(",")) {
      const selector = one.trim().replace(/\s+/g, " ");
      found.set(selector, [...(found.get(selector) ?? []), size]);
    }
  }
  return found;
}
const FLOOR = /^max\(var\(--text-[a-z]+\), var\(--least-text\)\)$/;

describe("the canvas's smallest words", () => {
  const canvas = sizes(read("WorkflowCanvas.module.css"));
  const note = sizes(read("NoteNode.module.css"));
  const ghosts = sizes(read("SavedPositionGhosts.module.css"));

  it.each([".tName", ".srcName", ".tOut", ".tLock", ".tMark", ".edgeWord"])("%s of a tile or a line", (name) => {
    expect(canvas.get(`.flow ${name}`)?.at(-1)).toMatch(FLOOR);
  });

  it("every size a note sets, its label's mark keeping the label's", () => {
    const own = [...note.keys()].filter((s) => !s.startsWith(".note "));
    expect(own.length).toBeGreaterThan(5);
    for (const selector of own) {
      if (note.get(selector)!.at(-1) === "inherit") continue;
      expect(note.get(`.note ${selector}`)?.at(-1), selector).toMatch(FLOOR);
    }
  });

  it("the outline of a place saved elsewhere", () => {
    expect(ghosts.get(".ghost")?.at(-1)).toMatch(FLOOR);
  });

  it("the room is worked out from the sizes at 100%", () => {
    const token = (name: string) => Number(new RegExp(`${name}:\\s*([\\d.]+)px`).exec(GLOBAL)?.[1]);
    expect([NAME_TEXT, UNDER_TEXT]).toEqual([token("--text-label"), token("--text-meta")]);
  });
});
