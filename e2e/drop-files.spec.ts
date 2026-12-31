// Dropping files on the Data page, by the browser's own drag: the files are
// real paths handed over by the input domain, so the event carries what a
// person's drag from a folder window carries, a dropped folder included. A
// script-made event cannot hold a folder.
import { test, expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isAllowedConsoleError } from "./console-allowlist";
import { buildGpkg } from "../test-support/gpkg";
import { listAnswered, routeHouse, trackConsole } from "./support";

const runId = Date.now().toString(36);
let dir: string;
test.beforeAll(async () => { dir = await mkdtemp(path.join(os.tmpdir(), "dezfil-drop-")); });
test.afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

const points = (name: string) => JSON.stringify({
  type: "FeatureCollection",
  features: [{ type: "Feature", properties: { name }, geometry: { type: "Point", coordinates: [8, 50] } }],
});
async function place(name: string, folder = dir): Promise<string> {
  const file = path.join(folder, `${name}.geojson`);
  await writeFile(file, points(name));
  return file;
}

/** The run's tables, by the names this case gave them. */
const tables = (page: Page, prefix: string) => page.evaluate(async (starts) =>
  ((await (await fetch("/api/tables")).json()) as { name: string }[]).map((t) => t.name).filter((n) => n.startsWith(starts)).sort(), prefix);

/** Drag the files in from outside the browser and let them go over the middle of the target. */
async function dropOn(page: Page, target: Locator, files: string[]): Promise<void> {
  const box = (await target.boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  const data = { items: [], files, dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "drop"] as const) await cdp.send("Input.dispatchDragEvent", { type, ...at, data });
  await cdp.detach();
}

const dialog = (page: Page) => page.getByRole("dialog", { name: "Add data" });
const places = {
  "the box": async (page: Page) => {
    await page.getByRole("button", { name: "Add data" }).first().click();
    await expect(dialog(page)).toBeVisible();
    return page.getByRole("button", { name: "Upload data files" });
  },
  "the page beside it": async (page: Page) => page.getByRole("heading", { level: 1, name: "Data" }),
};

for (const [where, target] of Object.entries(places)) {
  const key = where === "the box" ? "box" : "page";
  const cases: Record<string, (prefix: string) => Promise<{ files: string[]; expected: string[] }>> = {
    "one file": async (p) => ({ files: [await place(`${p}_a`)], expected: [`${p}_a`] }),
    "three files": async (p) => ({ files: await Promise.all(["a", "b", "c"].map((n) => place(`${p}_${n}`))), expected: [`${p}_a`, `${p}_b`, `${p}_c`] }),
    "a folder": async (p) => {
      const folder = path.join(dir, p);
      await mkdir(path.join(folder, "deeper"), { recursive: true });
      await place(`${p}_a`, folder);
      await place(`${p}_b`, path.join(folder, "deeper"));
      return { files: [folder], expected: [`${p}_a`, `${p}_b`] };
    },
    "a file with two layers": async (p) => {
      const file = path.join(dir, `${p}.gpkg`);
      buildGpkg(file, ["roads", "wells"].map((name) => ({ name, kind: "points", rows: [[8, 50, name]] })));
      return { files: [file], expected: [`${p}_roads`, `${p}_wells`] };
    },
  };
  for (const [index, [what, make]] of Object.entries(cases).entries()) {
    test(`${what} dropped on ${where}: every file is taken once`, async ({ page, context }) => {
      const errors = trackConsole(page);
      await routeHouse(context);
      const prefix = `d${key}${index}${runId}`;
      const { files, expected } = await make(prefix);
      let posts = 0;
      page.on("request", (r) => { if (r.method() === "POST" && new URL(r.url()).pathname === "/api/tables") posts += 1; });
      await page.goto("/data");
      await listAnswered(page);
      await dropOn(page, await target(page), files);
      // An all-imported batch closes its dialog, so nothing more is on its way.
      await expect(dialog(page)).toHaveCount(0, { timeout: 60_000 });
      await expect.poll(() => tables(page, prefix)).toEqual(expected);
      expect(posts).toBe(what === "a file with two layers" ? 1 : expected.length);
      expect(errors.filter((e) => !isAllowedConsoleError(e.text, e.url))).toEqual([]);
    });
  }
}

test("what is dropped while a file is on its way is taken once each, and in order", async ({ page, context }) => {
  const errors = trackConsole(page);
  await routeHouse(context);
  const prefix = `dwait${runId}`, names = ["a", "b", "c", "d"].map((n) => `${prefix}_${n}`);
  const [first, second, third] = await Promise.all(names.slice(0, 3).map((name) => place(name)));
  const folder = path.join(dir, prefix);
  await mkdir(folder);
  await place(names[3], folder);

  // The first file's request is held back until the others were dropped.
  let posts = 0, go = () => {};
  const held = new Promise<void>((resolve) => { go = resolve; });
  await page.route((url) => url.pathname === "/api/tables", async (route) => {
    if (route.request().method() === "POST" && ++posts === 1) await held;
    await route.continue();
  });
  await page.goto("/data");
  await listAnswered(page);
  const heading = page.getByRole("heading", { level: 1, name: "Data" }), box = dialog(page).getByRole("button", { name: "Upload data files" });
  await dropOn(page, heading, [first]);
  await expect.poll(() => posts).toBe(1);
  await dropOn(page, box, [second]);
  await expect(box).toContainText("(1 of 2)");
  // Behind the dialog now.
  await dropOn(page, heading, [third]);
  await expect(box).toContainText("(1 of 3)");
  await dropOn(page, box, [folder]);
  await expect(box).toContainText("(1 of 4)");
  expect(posts, "one at a time").toBe(1);
  go();
  await expect(dialog(page)).toHaveCount(0, { timeout: 60_000 });
  expect(posts).toBe(4);
  await expect.poll(() => tables(page, prefix)).toEqual(names);
  expect(errors.filter((e) => !isAllowedConsoleError(e.text, e.url))).toEqual([]);
});
