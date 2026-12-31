import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapOverview, TableListing } from "./api";
import type { ProjectOverview } from "./projects/model";
import type { WorkflowListing } from "./workflow-model";
import { SignedIn } from "./sharing/signed-in";
import { HostEvent, installDomHost, type HostElement } from "./testing/dom-host";
import { MapsScreen } from "./MapsScreen";
import { ProjectsScreen } from "./ProjectsScreen";
import { TablesScreen } from "./TablesScreen";
import { WorkflowsScreen } from "./WorkflowsScreen";
import { BUILT_IN_PICTURE_BASEMAPS } from "@/lib/test-support/basemaps";

/**
 * A card's Delete on the four list pages asks the same way: the bin opens a
 * question that names the item, and Escape, Cancel and a press beside it take
 * it back with nothing deleted. Once it is answered, the deleted card has
 * taken the bin with it, and focus lands on the next card's Delete rather
 * than on the document. Each page's list is a stand-in that holds its state,
 * so the page's own deletion removes the card; the server answers every
 * deletion.
 */

const server = vi.hoisted(() => ({ world: null as unknown, deleted: [] as string[], refuses: false }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/" }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light" }) }));
vi.mock("./builder/drawer/use-operations", () => ({ useOperations: () => ({ operations: [] }) }));
vi.mock("./builder/drawer/use-recipes", () => ({ useRecipes: () => ({ recipes: [], error: null, reload: vi.fn() }) }));
vi.mock("./use-view-prefs", async (original) => ({
  ...(await original<typeof import("./use-view-prefs")>()),
  useViewPrefs: () => ({ view: "grid", sort: "name", settled: true, setView: vi.fn(), setSort: vi.fn() }),
}));
vi.mock("./scope/use-scope", () => ({ useProjectScope: () => ({ scope: { kind: "all" }, setScope: vi.fn() }) }));
vi.mock("./scope/ScopeFilter", () => ({ ScopeFilter: () => null }));
// The lists' reads as state: a mutation changes what is drawn, and a
// re-read takes the server's list as it now stands.
vi.mock("./scope/use-scope-world", async () => {
  const { useState } = await import("react");
  return {
    useScopeWorld: () => {
      const [world, setWorld] = useState(server.world);
      return {
        state: { status: "ready", value: world },
        known: world,
        retry: () => {},
        mutate: (change: (w: unknown) => unknown) => setWorld(change),
        refresh: async () => setWorld(server.world),
      };
    },
  };
});
vi.mock("./projects/read", async () => {
  const { useState } = await import("react");
  return {
    useProjectsWorld: () => {
      const [world, setWorld] = useState(server.world);
      return {
        state: { status: "ready", value: world },
        known: world,
        retry: () => {},
        mutate: (change: (w: unknown) => unknown) => setWorld(change),
        refresh: async () => setWorld(server.world),
      };
    },
  };
});
vi.mock("./shell/use-project-name", () => ({ invalidateProjects: () => {} }));
vi.mock("./sharing/use-project-people", async (original) => ({
  ...(await original<typeof import("./sharing/use-project-people")>()),
  useProjectPeople: () => new Map(),
}));
vi.mock("./use-async-collection", () => ({
  useAsyncCollection: () => ({ state: { status: "ready", value: [] }, retry: vi.fn(), mutate: vi.fn(), replace: vi.fn() }),
}));
vi.mock("./use-grid-columns", () => ({ useGridColumns: () => null }));
vi.mock("./use-upload-queue", () => ({
  useUploadQueue: () => ({ entries: [], add: vi.fn(), dismiss: () => 0, current: () => ({ settled: true }), reset: vi.fn() }),
}));
vi.mock("./AddDataDialog", () => ({ AddDataDialog: () => null }));
vi.mock("./projects/AddToProjectDialog", () => ({ AddToProjectDialog: () => null }));
vi.mock("./AddToMapDialog", async (original) => ({ ...(await original<typeof import("./AddToMapDialog")>()), AddToMapDialog: () => null }));
vi.mock("./shell/PlainCrumbTail", () => ({ PlainCrumbTail: () => null }));

const ada = { name: "Ada Okafor", sqlName: "ada" };
const stamp = { createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-02T00:00:00Z", editRevision: "r1" };

const map = (id: string, name: string): MapOverview =>
  ({
    id, name, viewport: { lng: 0, lat: 0, zoom: 2 }, basemap: null, customBasemap: null, basemapLayers: null,
    note: null, legendCorner: null, legendOrder: null, timeline: null, widgets: [], widgetsPublished: false,
    publishToken: null, publishedAt: null, published: false, ...stamp,
    projectId: null, owner: ada, home: ada.sqlName, layerCount: 1, layerColors: [],
  }) as unknown as MapOverview;
const workflow = (id: string, name: string): WorkflowListing =>
  ({
    id, name, origin: "workflow", projectId: null, ...stamp,
    summary: { status: "never_run", count: 0, nodes: 1, sources: 0, liveOutputs: 0 }, steps: [], owner: ada, home: ada.sqlName,
  }) as unknown as WorkflowListing;
const project = (id: string, name: string): ProjectOverview => ({
  id, name, note: null, ...stamp, mapCount: 0, publishedMapCount: 0, recipeCount: 0, tableCount: 0,
  sizeBytes: 0, sizeComplete: true, role: "owner", owner: ada,
});
const table = (name: string): TableListing =>
  ({
    id: `t-${name}`, name, qualifiedName: name, owner: ada, geometryColumn: "geom", geometryType: "POINT",
    rowCount: 10, sizeBytes: 100, projectIds: [], source: "upload", ...stamp, importedAt: null,
  }) as unknown as TableListing;

/** What each page lists, and the key the server deletes it by. */
const pages = {
  Maps: {
    screen: () => <MapsScreen pictureBasemaps={BUILT_IN_PICTURE_BASEMAPS} />,
    world: () => ({ projects: [], all: [], scoped: [map("m1", "Berth occupancy"), map("m2", "Station catchments")] }),
    path: /^\/api\/maps\/(\w+)$/,
    drop: (w: { all: { id: string }[]; scoped: { id: string }[] }, key: string) => ({ ...w, all: w.all.filter((x) => x.id !== key), scoped: w.scoped.filter((x) => x.id !== key) }),
  },
  Workflows: {
    screen: () => <WorkflowsScreen />,
    world: () => ({ projects: [], all: [], scoped: [workflow("w1", "Permit geocoding"), workflow("w2", "Vessel density")] }),
    path: /^\/api\/recipes\/(\w+)$/,
    drop: (w: { all: { id: string }[]; scoped: { id: string }[] }, key: string) => ({ ...w, all: w.all.filter((x) => x.id !== key), scoped: w.scoped.filter((x) => x.id !== key) }),
  },
  Projects: {
    screen: () => <ProjectsScreen />,
    world: () => ({ projects: [project("p1", "Port traffic"), project("p2", "Quay survey")], maps: [], workflows: [], tables: [] }),
    path: /^\/api\/projects\/(\w+)$/,
    drop: (w: { projects: { id: string }[] }, key: string) => ({ ...w, projects: w.projects.filter((x) => x.id !== key) }),
  },
  Data: {
    screen: () => <TablesScreen />,
    world: () => ({ projects: [], all: [], scoped: [table("quays"), table("roads")] }),
    // The dialog deletes by the table's identifier.
    path: /^\/api\/tables\/([\w-]+)$/,
    drop: (w: { all: { id: string }[]; scoped: { id: string }[] }, key: string) => ({ ...w, all: w.all.filter((x) => x.id !== key), scoped: w.scoped.filter((x) => x.id !== key) }),
  },
} as const;

let host: ReturnType<typeof installDomHost>;
let container: HostElement;
let root: ReturnType<typeof createRoot>;
let page: (typeof pages)[keyof typeof pages];

beforeEach(() => {
  server.deleted = [];
  server.refuses = false;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const key = page.path.exec(url)?.[1];
    const readers = /^\/api\/tables\/([\w-]+)\/readers\?allowIncomplete=true$/.exec(url)?.[1];
    if (readers) return Response.json({ table: { id: readers, name: readers.slice(2), rowCount: 10 }, readers: [], unlisted: 0 });
    // A map is read again at the first press: it is still a draft in no project.
    const drawn = (server.world as { scoped?: { id: string }[] }).scoped?.find((item) => item.id === key);
    if (!init?.method && url.startsWith("/api/maps/") && drawn) return Response.json(drawn);
    if (init?.method === "DELETE" && server.refuses) return Response.json({ error: { code: "internal", message: "Not now." } }, { status: 500 });
    if (init?.method === "DELETE" && key) {
      server.deleted.push(key);
      server.world = (page.drop as (w: unknown, key: string) => unknown)(server.world, key);
      return new Response(null, { status: 204 });
    }
    return Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });
  }));
  host = installDomHost();
  Object.assign(host.window, { setTimeout, clearTimeout });
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  vi.unstubAllGlobals();
});

async function settle() {
  for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
const question = () => host.document.querySelector('[role="dialog"]');
const answer = async (words: RegExp) => {
  const button = question()!.querySelectorAll("button").find((b) => words.test(b.textContent))!;
  expect(button.disabled, "the question is ready").toBe(false);
  await act(async () => button.click());
  await settle();
};
const deletes = () => container.querySelectorAll("button").filter((b) => /^Delete /.test(b.getAttribute("aria-label") ?? ""));

describe.each(Object.keys(pages) as (keyof typeof pages)[])("the %s page's Delete", (name) => {
  /** Draws the page and opens the question about a card. */
  async function ask(at: number) {
    page = pages[name];
    server.world ??= page.world();
    await act(async () => root.render(<SignedIn account={ada}>{page.screen()}</SignedIn>));
    await settle();
    const bin = deletes()[at];
    // A pointer press: a browser need not focus the button.
    await act(async () => bin.click());
    await settle();
    return bin;
  }
  beforeEach(() => { server.world = null; });

  it.each([
    ["Escape", () => {
      const event = Object.assign(new HostEvent("keydown", { bubbles: true, cancelable: true }), { key: "Escape" });
      (host.document.activeElement ?? host.document.body).dispatchEvent(event);
    }],
    ["Cancel", () => { question()!.querySelectorAll("button").find((b) => b.textContent === "Cancel")!.click(); }],
  ])("is taken back by %s, with nothing deleted and the focus on the bin", async (_how, back) => {
    const bin = await ask(0);
    const item = bin.getAttribute("aria-label")!;
    expect([question()?.getAttribute("aria-label"), question()?.querySelector("strong")?.textContent]).toEqual([item, `${item}?`]);
    // The bin itself never turns into the button that deletes.
    expect([bin.textContent, bin.getAttribute("aria-label")]).toEqual(["", item]);
    await act(async () => back());
    await settle();
    expect([question(), server.deleted, deletes().length]).toEqual([null, [], 2]);
    expect(host.document.activeElement).toBe(bin);
  });

  it("deletes on the red button, and leaves focus on the next card's Delete", async () => {
    const bin = await ask(0);
    const next = deletes()[1];
    const gone = bin.getAttribute("aria-label");
    await answer(/^Delete /);
    expect([server.deleted.length, question()]).toEqual([1, null]);
    expect(deletes().map((b) => b.getAttribute("aria-label"))).not.toContain(gone);
    expect(next.isConnected, "focus is on something still on the page").toBe(true);
    expect(host.document.activeElement).toBe(next);
  });

  it("lands on the previous card's Delete when the last card goes, and on the heading after the only one", async () => {
    const [first] = [await ask(1), deletes()[0]].slice(1);
    await answer(/^Delete /);
    expect(host.document.activeElement).toBe(first);
    await act(async () => first.click());
    await settle();
    await answer(/^Delete /);
    expect(host.document.activeElement?.tagName).toBe("H1");
  });

  it("keeps the question and says why when it is refused", async () => {
    server.refuses = true;
    await ask(0);
    await answer(/^Delete /);
    expect(question()?.textContent).toContain("Not now.");
    expect(deletes()).toHaveLength(2);
    server.refuses = false;
    await answer(/^Delete /);
    expect([server.deleted.length, question()]).toEqual([1, null]);
  });
});
