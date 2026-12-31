import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TableListing } from "../../api";
import type { ProjectScope } from "../../scope/model";
import { mountForm } from "../../testing/field-host";
import { AddLayerCatalog } from "./AddLayerCatalog";
import { CatalogTableBrowser } from "./CatalogTableBrowser";
import type { CatalogRequest } from "./AddLayerCatalog";

/** Add layer where there is no table to offer: what the list says, what is
 * left of the window around it, and where its button leads. */

const table = (name: string, ...projectIds: string[]) =>
  ({ id: name, name, qualifiedName: name, projectIds, source: "upload", geometryColumn: "geom", geometryType: "POINT", rowCount: 3 }) as unknown as TableListing;
const PROJECTS = [{ id: "tram", name: "Tram corridors" }, { id: "atlas", name: "Atlas" }];
const FILED = [table("roads", "atlas"), table("stations", "atlas")];

const world = vi.hoisted(() => ({ all: [] as unknown[] }));
vi.mock("./use-catalog-tables", () => ({ useCatalogTables: ({ scope }: { scope: ProjectScope }) => {
  const all = world.all as TableListing[];
  const offered = scope.kind === "all" ? all : all.filter((t) => (scope.kind === "project" ? t.projectIds.includes(scope.id) : scope.kind === "none" && t.projectIds.length === 0));
  return { listing: { world: { projects: PROJECTS, all }, worldError: null, offered, offeredError: null, onRetry: () => {} }, retry: () => {} };
} }));
vi.mock("../drawer/use-recipes", () => ({ useRecipes: () => ({ recipes: [], error: null, reload: () => {} }) }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("../../ui/Dialog", () => ({ Dialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("../../scope/ScopeFilter", () => ({ ScopeFilter: ({ onPick }: { onPick: (id: string) => void }) => <button onClick={() => onPick("none")}>Filter</button> }));
vi.mock("../../UploadZone", () => ({ UploadZone: () => <p data-upload-zone /> }));
vi.mock("../../UrlImportPane", async (original) => ({ ...(await original<object>()), UrlImportPane: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

let form: ReturnType<typeof mountForm>;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ columns: [], rowCount: 0, preview: [], previewTruncated: false, runtimeMs: 1 })));
  form = mountForm();
});
afterEach(() => {
  form.unmount();
  vi.unstubAllGlobals();
});

const open = async (all: TableListing[], projectId: string | null, request: CatalogRequest = { kind: "add" }) => {
  world.all = all;
  await form.render(
    <AddLayerCatalog request={request} onClose={() => {}} createLayer={vi.fn()} onPostgisTableImported={vi.fn()}
      uploadQueue={{ entries: [], active: null, position: 0, skips: [], softNotes: null, add: vi.fn() } as never} projectId={projectId} mapId="m1" />,
  );
};
const source = (name: string) => form.press(form.all("[aria-current]").find((b) => b.textContent.startsWith(name))!);
const text = () => form.main.textContent;
const buttons = () => form.all("button").map((b) => b.textContent);
const around = () => ({ search: form.all('[aria-label="Search tables"]').length, filter: buttons().includes("Filter"), foot: buttons().includes("Add layer") });
const rows = () => form.all("[aria-pressed]").map((b) => b.getAttribute("aria-label"));

describe("Add layer › Tables", () => {
  it("leads who has no table yet to the upload", async () => {
    await open([], null);
    // The other tab of Files was open last.
    await source("Files");
    await form.press(form.button("From URL"));
    await source("Tables");
    expect(text()).toContain("No tables yetUpload a file, or take open data from Overture Maps or OpenStreetMap.");
    expect(around()).toEqual({ search: 0, filter: false, foot: false });
    expect(form.all('[placeholder="Layer name"]')).toHaveLength(0);
    await form.press(form.button("Upload a file"));
    expect(form.all("[data-upload-zone]")).toHaveLength(1);
    // The button is gone, and the focus stands on the part it led to.
    expect(form.document.activeElement?.textContent).toContain("Files");
    expect(form.document.activeElement?.getAttribute("aria-current")).toBe("true");
  });

  it("names the picked project that has none, and shows them all", async () => {
    await open(FILED, "tram");
    await source("Tables");
    expect(text()).toContain("No tables in Tram corridorsYour other tables are not in this project.");
    expect(around()).toEqual({ search: 1, filter: true, foot: true });
    expect(buttons()).not.toContain("Upload a file");
    await form.press(form.button("Show all tables"));
    expect(rows()).toEqual(["roads", "stations"]);
    expect(text()).not.toContain("No tables in");
    expect(form.document.activeElement?.getAttribute("aria-label")).toBe("Search tables");
  });

  it("says that every table is in a project", async () => {
    await open(FILED, null);
    await source("Tables");
    await form.press(form.button("Filter"));
    expect(text()).toContain("Every table is in a project");
    expect(around()).toEqual({ search: 1, filter: true, foot: true });
    await form.press(form.button("Show all tables"));
    expect(rows()).toEqual(["roads", "stations"]);
  });

  it("keeps its line for a search without a match", async () => {
    await open(FILED, null);
    await source("Tables");
    await form.type(form.one('[aria-label="Search tables"]'), "ferries");
    expect(text()).toContain("No table name matches “ferries”.");
    expect(buttons()).not.toContain("Show all tables");
    expect(around()).toEqual({ search: 1, filter: true, foot: true });
  });
});

describe.each([
  ["Add layer › SQL query", { kind: "add" }],
  ["Edit source", { kind: "edit", layerId: "l1", layerName: "Roads", sql: "SELECT 1" }],
] as [string, CatalogRequest][])("the short list in %s", (_, request) => {
  const start = async (all: TableListing[], projectId: string | null) => {
    await open(all, projectId, request);
    if (request.kind === "add") await source("SQL query");
  };

  it("says the first line alone, without the upload", async () => {
    await start([], null);
    expect(text()).toContain("No tables yet");
    expect(text()).not.toContain("take open data");
    expect(buttons()).not.toContain("Upload a file");
    expect(buttons()).not.toContain("Show all tables");
  });

  it("leads out of an empty project", async () => {
    await start(FILED, "tram");
    expect(text()).toContain("No tables in Tram corridors");
    expect(text()).not.toContain("Your other tables");
    await form.press(form.button("Show all tables"));
    expect(rows()).toEqual(["roads", "stations"]);
    expect(form.document.activeElement?.getAttribute("aria-label")).toBe("Search tables");
  });
});

it.each([["at length", () => {}], ["in one line", undefined]])("says it %s in a place that stood while the tables loaded, so it is read out", async (_, onUpload) => {
  let arrive!: (all: TableListing[]) => void;
  function Browser() {
    const [all, setAll] = useState<TableListing[] | null>(null);
    arrive = setAll;
    return <CatalogTableBrowser selected={null} onPick={() => {}} onUpload={onUpload}
      listing={{ world: all && { projects: [], all }, worldError: null, offered: all, offeredError: null, scope: { kind: "all" }, onScope: () => {}, onRetry: () => {} }} />;
  }
  await form.render(<Browser />);
  expect(text()).toContain("Loading tables…");
  const place = form.one('[aria-live="polite"]');
  expect(place.textContent).toBe("");
  arrive([]);
  await form.settle();
  expect(form.one('[aria-live="polite"]')).toBe(place);
  expect(place.textContent).toContain("No tables yet");
});
