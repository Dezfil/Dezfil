import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * A preview lies over the workspace and is the page a reader gets: nothing of
 * the workspace's mode, look or shortcuts may reach it, and nothing of it the
 * workspace.
 */
const root = fileURLToPath(new URL("../../..", import.meta.url));
const text = (file: string) => readFileSync(`${root}/${file}`, "utf8");

const tokens = (sheet: string, selector: string) => {
  const from = sheet.indexOf(`\n${selector} {`);
  if (from === -1) throw new Error(`no block ${selector}`);
  const body = sheet.slice(from, sheet.indexOf("\n}", from));
  return new Map([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.replace(/\s+/g, " ")]));
};

describe("a preview by day over a dark workspace", () => {
  const globals = text("src/app/globals.css"), look = text("src/app/look.css");
  const day = tokens(globals, ":root");
  // What the page's root and the page itself hand back.
  const restated = new Map([...tokens(look, "[data-look-default]"), ...tokens(globals, '[data-look-default] > [data-view-theme="light"]')]);
  const night = [...tokens(globals, '[data-view-theme="dark"]').keys()]
    // The sign-in pages' photograph.
    .filter((name) => !name.startsWith("--entry-"));

  it("has the day's value of everything the night sets", () => {
    expect(night.length).toBeGreaterThan(30);
    expect(night.filter((name) => restated.get(name) !== day.get(name))).toEqual([]);
  });
});

describe("the builder's keys under a preview", () => {
  /** What needs no look at the preview, and why. */
  const RESTS_ANYWAY: Record<string, string> = {
    "src/components/builder/CornerDrag.tsx": "only while the pointer drags the legend",
    "src/components/builder/assistant/AssistantShell.tsx": "only with the focus inside the assistant's pane",
    "src/components/map/coordinates-menu.tsx": "the page in a preview has this menu too, and the builder's own closes when anything else is pressed or focused",
  };
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "src/components/builder", "src/components/map"], { cwd: root, encoding: "utf8" })
    .split("\n").filter((file) => /\.tsx?$/.test(file) && !/\.test\./.test(file));
  const listening = files.filter((file) => /(?:window|document)\s*\.addEventListener\(\s*"key(?:down|up|press)"/.test(text(file)));

  it("rest, every one of them", () => {
    expect(listening).toContain("src/components/builder/use-map-history.ts");
    expect(listening.filter((file) => !/\bunderPreview\(\)/.test(text(file)) && !RESTS_ANYWAY[file])).toEqual([]);
    expect(Object.keys(RESTS_ANYWAY).filter((file) => !listening.includes(file))).toEqual([]);
  });
});
