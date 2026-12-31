import { readFileSync } from "node:fs";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddDataDialog } from "./AddDataDialog";
import { mountForm } from "./testing/field-host";
import { cssRules } from "./testing/css-rules";
import type { UploadQueue } from "./use-upload-queue";

/**
 * Add data in a window of a phone's size: its name and the way out share the
 * first row, the four sources stand under it, and the pane has the rest. The
 * window is marked, and its controls take a finger's size from the mark.
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => "/data" }));
vi.mock("./shell/use-project-name", () => ({ useProjectName: () => null }));
vi.mock("./use-instance-rules", async (original) => ({ ...(await original<object>()), useStorageFullLine: () => null }));
vi.mock("./AddDataFilesPane", () => ({ AddDataFilesPane: ({ close }: { close: React.ReactNode }) => <div data-pane="files">{close}</div> }));
vi.mock("./OverturePane", () => ({ OverturePane: () => <div data-pane="overture" /> }));
vi.mock("./OsmPane", () => ({ OsmPane: () => <div data-pane="osm" /> }));
vi.mock("./connections/PostgisPane", () => ({ PostgisPane: () => <div data-pane="postgis" /> }));

const queue = { entries: [], projectId: null, active: null, settled: false, position: 1, skips: [], batch: 0, matching: null, current: () => ({ matching: null }), registerMatchingGate: () => () => {}, resolveMatching: () => {} } as unknown as UploadQueue;
let form: ReturnType<typeof mountForm>, closed: number;
const show = (width: number, height: number, over: Partial<ComponentProps<typeof AddDataDialog>> = {}) => {
  Object.assign(form.document.documentElement, { clientWidth: width, clientHeight: height });
  return form.render(<AddDataDialog open onClose={() => { closed++; }} onTableCreated={() => {}} onPostgisTableCreated={() => {}} uploadQueue={queue} {...over} />);
};
beforeEach(() => { closed = 0; form = mountForm(); Object.assign(form.document.defaultView!, { matchMedia: () => ({ matches: true }) }); });
afterEach(() => form.unmount());

const closes = () => form.all("button").filter((b) => b.getAttribute("aria-label") === "Close");
const inNav = (el: { closest: (s: string) => unknown }) => el.closest("nav") !== null;

describe("Add data on a phone", () => {
  it("has its one way out beside its name, over every source", async () => {
    await show(390, 844);
    expect(form.one('[role="dialog"]').getAttribute("data-phone-page")).toBe("window");
    for (const name of ["Files", "Overture Maps", "OpenStreetMap", "PostGIS"]) {
      await form.press(form.all("button").find((b) => b.textContent.startsWith(name))!);
      expect(closes(), name).toHaveLength(1);
      expect(inNav(closes()[0]), name).toBe(true);
    }
    await form.press(closes()[0]);
    expect(closed).toBe(1);
  });

  it("keeps the way out in the pane's head in a wide window", async () => {
    await show(1280, 720);
    expect(form.one('[role="dialog"]').getAttribute("data-phone-page")).toBeNull();
    expect(closes()).toHaveLength(1);
    expect(inNav(closes()[0])).toBe(false);
  });

  // A phone on its side can be as narrow as 667 px. It has no height for the
  // sources over the pane, and they stand beside it.
  it.each([[390, 844, true], [667, 375, false], [740, 360, false], [844, 390, false], [1280, 720, false]])("has one of its two forms at %d by %d, and not half of each", async (width, height, over) => {
    await show(width, height);
    expect(form.one('[role="dialog"]').getAttribute("data-stacked") !== null).toBe(over);
    expect(inNav(closes()[0])).toBe(over);
    expect(closes()).toHaveLength(1);
    // The one mark decides, and no width beside it.
    const css = readFileSync("src/components/AddDataDialog.module.css", "utf8");
    expect(css).not.toMatch(/@media[^{]*width/);
  });

  it("lays the sources out two by two over the pane, with nothing to scroll sideways", () => {
    const nav = cssRules("src/components/AddDataDialog.module.css").filter((rule) => /\.nav$/.test(rule.selector));
    expect(nav.find((rule) => rule.selector === ".dialog[data-stacked] .nav")?.body).toMatch(/grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/);
    expect(nav.map((rule) => rule.body).join()).not.toContain("overflow-x");
  });
});
