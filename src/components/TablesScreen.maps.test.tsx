import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DataPage from "@/app/(workspace)/data/page";
import { BUILT_IN_ATTRIBUTION } from "@/lib/basemap";
import type { TableListing } from "./api";
import { SignedIn } from "./sharing/signed-in";
import { IN_VIEW_MS } from "./table-picture-ask";
import { installDomHost, type HostElement } from "./testing/dom-host";
import type { WorkflowListing } from "./workflow-model";

/**
 * The Data page for somebody with small maps on their cards: the pictures are
 * on the cards alone, credited in one line under the list. A workflow's folder
 * and the list view are as they are for everybody.
 */
const page = vi.hoisted(() => ({ view: "grid" as "grid" | "list", world: null as unknown, workflows: [] as unknown[] }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/data" }));
vi.mock("./use-view-prefs", async (original) => ({
  ...(await original<typeof import("./use-view-prefs")>()),
  useViewPrefs: () => ({ view: page.view, sort: "updated", settled: true, setView: vi.fn(), setSort: vi.fn() }),
}));
vi.mock("./scope/use-scope", () => ({ useProjectScope: () => ({ scope: { kind: "all" }, setScope: vi.fn() }) }));
vi.mock("./scope/use-scope-world", () => ({
  useScopeWorld: () => ({ state: { status: "ready", value: page.world }, known: page.world, retry: vi.fn(), mutate: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("./scope/ScopeFilter", () => ({ ScopeFilter: () => null }));
vi.mock("./use-async-collection", () => ({
  useAsyncCollection: () => ({ state: { status: "ready", value: page.workflows }, retry: vi.fn(), mutate: vi.fn(), replace: vi.fn() }),
}));
vi.mock("./use-grid-columns", () => ({ useGridColumns: () => null }));
vi.mock("./use-upload-queue", () => ({
  useUploadQueue: () => ({ entries: [], add: vi.fn(), dismiss: () => 0, current: () => ({ settled: true }), reset: vi.fn() }),
}));
vi.mock("./AddDataDialog", () => ({ AddDataDialog: () => null }));
vi.mock("./projects/AddToProjectDialog", () => ({ AddToProjectDialog: () => null }));
vi.mock("./AddToMapDialog", async (original) => ({ ...(await original<typeof import("./AddToMapDialog")>()), AddToMapDialog: () => null }));
vi.mock("./builder/drawer/use-recipes", () => ({ useRecipes: () => ({ recipes: [], error: null, reload: vi.fn() }) }));
vi.mock("./shell/PlainCrumbTail", () => ({ PlainCrumbTail: () => null }));
vi.mock("./ExportMenu", () => ({ ExportMenu: () => null }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

const ada = { name: "Ada Okafor", sqlName: "ada" }, AT = "2026-09-01T00:00:00Z";
const table = (id: string, name: string): TableListing => ({
  id, name, qualifiedName: name, owner: ada, file: `tables/${id}.parquet`, geometryColumn: "geom", geometryType: "POLYGON",
  rowCount: 10, sizeBytes: 100, projectIds: [], source: "operation", sourceParams: null, createdAt: AT, importedAt: AT, crsAssumed: false, headerSuspect: false,
}) as unknown as TableListing;
const workflow = {
  id: "w", name: "Buffer roads", origin: "workflow", projectId: null, createdAt: AT, updatedAt: AT, owner: ada, home: "ada",
  summary: { status: "never_run", count: 0, nodes: 2, sources: 1, liveOutputs: 1 }, steps: [{ id: "s", output: { id: "t-made" } }],
} as unknown as WorkflowListing;

let host: ReturnType<typeof installDomHost>;
let container: HostElement;
let root: ReturnType<typeof createRoot>;
let asked: string[];
beforeEach(() => {
  asked = [];
  page.world = { projects: [], all: [], scoped: [table("t-loose", "blocks"), table("t-made", "buffered")] };
  page.workflows = [workflow];
  vi.useFakeTimers();
  host = installDomHost();
  Object.assign(host.window, { setTimeout, clearTimeout });
  host.document.documentElement.setAttribute("data-look-datacards", "map");
  vi.stubGlobal("fetch", vi.fn(async (address: string) => {
    if (!address.includes("/picture")) return Response.json({});
    asked.push(address.split("?")[0]);
    return new Response(new Blob(["webp"]), { headers: { "content-type": "image/webp" } });
  }));
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:1");
  vi.spyOn(URL, "revokeObjectURL").mockReturnValue();
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  host.uninstall();
});

const open = async (view: "grid" | "list") => {
  page.view = view;
  const data = await DataPage({ searchParams: Promise.resolve({}) });
  await act(async () => root.render(<SignedIn account={ada}>{data}</SignedIn>));
  await act(async () => { await vi.advanceTimersByTimeAsync(IN_VIEW_MS); });
};
const credits = () => container.querySelectorAll("[data-picture-credit]").map((line) => [line.getAttribute("data-picture-credit"), line.textContent]);
const strips = () => container.querySelectorAll("[data-table-strip]");

it("shows the pictures on the cards, credited under the list, and leaves a workflow's folder as it is", async () => {
  await open("grid");
  expect(asked).toEqual(["/api/tables/t-loose/picture"]);
  expect(strips().map((strip) => strip.closest("article")!.getAttribute("data-table-card"))).toEqual(["blocks"]);
  const [[place, words]] = credits();
  expect(place).toBe("page");
  for (const { label } of BUILT_IN_ATTRIBUTION) expect(words).toContain(label);
  // Under the part that scrolls, so it stands whatever the scroll.
  const line = container.querySelector("[data-picture-credit]")!, beside = line.parentElement!.children;
  expect(beside[beside.indexOf(line) - 1].querySelector("[data-table-card]")).not.toBeNull();
});

it("counts one row as one, on a card with its map or its drawing, and under the list", async () => {
  page.world = { projects: [], all: [], scoped: [{ ...table("t-loose", "blocks"), rowCount: 1 }] };
  page.workflows = [];
  const said = (at: string) => container.querySelector(at)!.textContent.replace(/\s+/g, " ");
  await open("grid");
  expect(said("[data-card-count]")).toBe("1 row · 100 B");
  host.document.documentElement.removeAttribute("data-look-datacards");
  act(() => root.unmount());
  root = createRoot(container as unknown as Element);
  await open("grid");
  expect(said("[data-table-card]")).toMatch(/^1 row · 100 B/);
  await open("list");
  expect(container.textContent.replace(/\s+/g, " ")).toMatch(/1 table · 1 row ·/);
});

it("shows and asks for none in the list view", async () => {
  await open("list");
  expect(container.querySelectorAll("[data-table-row]")).toHaveLength(1);
  expect([asked, strips(), credits()]).toEqual([[], [], []]);
});
