import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { MapOverview } from "./api";
import { MapsScreen } from "./MapsScreen";
import { SignedIn } from "./sharing/signed-in";
import { BUILT_IN_PICTURE_BASEMAPS } from "@/lib/test-support/basemaps";

/**
 * The Maps page's list view: a map's project has a column of its own after
 * the name, every heading stands over its own column, and where they do not
 * all fit the project's is the first to go. A row is a button, read by its
 * name alone, so the project is what describes it.
 */

const lists = vi.hoisted(() => ({ world: null as unknown }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light" }) }));
vi.mock("./use-view-prefs", async (original) => ({
  ...(await original<typeof import("./use-view-prefs")>()),
  useViewPrefs: () => ({ view: "list", sort: "edited", settled: true, setView: vi.fn(), setSort: vi.fn() }),
}));
vi.mock("./scope/use-scope", () => ({ useProjectScope: () => ({ scope: { kind: "all" }, setScope: vi.fn() }) }));
vi.mock("./scope/use-scope-world", () => ({
  useScopeWorld: () => ({ state: { status: "ready", value: lists.world }, known: lists.world, retry: vi.fn(), mutate: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("./MapStrip", () => ({ MapStrip: () => null }));

const bo = { name: "Bo Lindqvist", sqlName: "bo" };
const map = (id: string, name: string, projectId: string | null): MapOverview =>
  ({
    id, name, widgets: [], widgetsPublished: false, publishToken: null, publishedAt: null, published: false,
    createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-02T00:00:00Z", editRevision: "r1",
    projectId, owner: bo, home: bo.sqlName, layerCount: 2, layerColors: [],
  }) as unknown as MapOverview;

const drawn = () => {
  lists.world = {
    projects: [{ id: "berlin", name: "Berlin cycling safety" }], all: [],
    scoped: [map("m1", "Collisions through the year", "berlin"), map("m2", "Modal filters", null), map("m3", "Bike lane gaps", "gone")],
  };
  return renderToStaticMarkup(<SignedIn account={bo}><MapsScreen pictureBasemaps={BUILT_IN_PICTURE_BASEMAPS} /></SignedIn>);
};
/** The columns a heading or a row is made of, in order. */
const columns = (html: string) => [...html.matchAll(/class="[^"]*?_(col[A-Z][a-z]+)_/g)].map((m) => m[1]);
const rowOf = (html: string, name: string) => /<button[^>]*aria-label="Open [^>]*>.*?<\/button>/.exec(html.slice(html.lastIndexOf("<button", html.indexOf(`aria-label="Open ${name}"`))))![0];

describe("the Maps list's columns", () => {
  it("has the project after the name, and every heading over its own column", () => {
    const html = drawn();
    const head = html.slice(html.indexOf("_listHead_"), html.indexOf("<button", html.indexOf("_listHead_")));
    expect(columns(head)).toEqual(["colThumb", "colName", "colProject", "colMeta", "colState", "colWhen", "colActs"]);
    expect(columns(rowOf(html, "Modal filters"))).toEqual(columns(head));
    expect(head.replace(/<[^>]+>/g, "|").split("|").filter(Boolean).slice(-5)).toEqual(["Map name", "Project", "Layers", "Status", "Last changed"]);
  });

  it("names the project, says nothing for none, and says one the reader is not in", () => {
    const html = drawn();
    const cell = (name: string) => /_colProject_[^"]*">(.*?)<\/span><span class="[^"]*_colMeta_/.exec(rowOf(html, name))![1];
    // The name is whole in the hint where the column cuts it.
    expect(cell("Collisions through the year")).toMatch(/aria-label="Project: Berlin cycling safety" title="Berlin cycling safety">Berlin cycling safety<\/span>$/);
    expect(cell("Modal filters")).toBe("");
    expect(cell("Bike lane gaps")).toContain('data-hint="Its people still see this map. The folder button takes it out."');
    expect(cell("Bike lane gaps")).toMatch(/>in a project you’re not in<\/span>$/);
  });

  it("reads the project after the row's name", () => {
    const html = drawn();
    for (const [name, id] of [["Collisions through the year", "m1"], ["Bike lane gaps", "m3"]]) {
      expect(rowOf(html, name)).toContain(`aria-describedby="project-of-${id}"`);
      expect(rowOf(html, name)).toContain(`id="project-of-${id}"`);
    }
    expect(rowOf(html, "Modal filters")).not.toContain("aria-describedby");
  });

  it("lets the project's column go first where the card is too narrow, and keeps the name and the time", () => {
    const css = readFileSync("src/components/gallery.module.css", "utf8");
    const leaves = [...css.matchAll(/@container \(max-width: (\d+)px\) \{\s*\.(?:mapList|rowList) \.(col\w+) \{\s*display: none;/g)].map((m) => [m[2], Number(m[1])] as const);
    expect(leaves.map(([column]) => column)).toEqual(["colProject", "colMeta", "colState", "colActs"]);
    expect([...leaves].sort((a, b) => b[1] - a[1])).toEqual(leaves);
  });
});
