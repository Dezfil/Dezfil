import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closePrivateState, openPrivateState } from "./auth/private-state";
import { AddLayerCatalog } from "./builder/add-layer/AddLayerCatalog";
import { OsmPane } from "./OsmPane";
import { mountForm } from "./testing/field-host";

/** An OpenStreetMap query written by hand outlives its window, as an SQL query
 * beside it does. */

vi.mock("./builder/add-layer/use-catalog-tables", () => ({ useCatalogTables: () => ({ listing: {}, retry: () => {} }) }));
vi.mock("./builder/add-layer/CatalogTableBrowser", () => ({ CatalogTableBrowser: () => null }));
vi.mock("./UploadZone", () => ({ UploadZone: () => <p>Drop a file</p> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
const map = vi.hoisted(() => ({ shape: null as null | ((shape: unknown) => void) }));
vi.mock("next/dynamic", () => ({
  default: () => function Lazy(props: { value: string; onChange?: (text: string) => void; onShape?: (shape: unknown) => void }) {
    if (props.onShape) { map.shape = props.onShape; return null; }
    return <textarea value={props.value} onChange={(e) => props.onChange!(e.target.value)} />;
  },
}));

let form: ReturnType<typeof mountForm>;
let open: boolean;
let imports: { body: Record<string, unknown>; answer: (response: Response) => void }[];
beforeEach(() => {
  imports = [];
  vi.stubGlobal("fetch", vi.fn((path: string, init?: RequestInit) => new Promise<Response>((answer) => {
    if (path === "/api/imports/osm") imports.push({ body: JSON.parse(String(init!.body)) as Record<string, unknown>, answer });
  })));
  form = mountForm();
});
afterEach(() => { form.unmount(); closePrivateState(); openPrivateState("alice"); vi.unstubAllGlobals(); });

const press = async (starts: string) => {
  await form.press(form.all("button").find((b) => b.textContent.startsWith(starts) || b.getAttribute("aria-label") === starts)!);
  await form.settle();
};
const drawnArea = () => act(async () => { map.shape!({ kind: "bbox", bbox: [13.3, 52.45, 13.35, 52.5] }); });
const editor = () => form.all("textarea")[0];
const written = () => (editor() ? form.props(editor()).value : null);
const offers = (label: string) => form.all("button").some((b) => b.textContent === label);
const MINE = "node[natural=tree](52.4,13.3,52.5,13.4);out;";

describe("in Add layer", () => {
  const shown = async (mapId = "m1") => {
    open = true;
    const close = () => { open = false; void act(async () => { await form.render(null); }); };
    await form.render(
      <AddLayerCatalog request={{ kind: "add" }} mapId={mapId} onClose={close} createLayer={vi.fn()} onPostgisTableImported={vi.fn()}
        uploadQueue={{ entries: [], active: null, position: 0, skips: [], softNotes: null, add: vi.fn() } as never} />,
    );
    await form.settle();
    await press("OpenStreetMap");
    await drawnArea();
  };
  const CLOSES: [string, () => Promise<unknown>][] = [
    ["Escape", async () => { form.one('[role="dialog"]').focus(); await form.pressKey("Escape"); await form.settle(); }],
    ["the cross", async () => { await press("Close"); }],
    ["a click outside", async () => { const scrim = form.one('[role="dialog"]').parentNode as Parameters<typeof form.props>[0]; await act(async () => form.props(scrim).onMouseDown!({ target: scrim, currentTarget: scrim })); await form.settle(); }],
    ["another source", async () => { await press("Overture"); await form.render(null); open = false; }],
  ];

  it.each(CLOSES)("a query typed in its drawer is there again after %s, and Cancel begins anew", async (_, close) => {
    await shown();
    await press("Edit query");
    const made = written();
    await form.type(editor(), MINE);
    await close();
    expect(open).toBe(false);
    await shown();
    expect(written()).toBe(MINE);
    await press("Cancel");
    expect(offers("↺ Regenerate from form")).toBe(false);
    await close(); await shown();
    expect(written()).toBeNull();
    await press("Edit query");
    expect(written()).toBe(made);
  });

  it("one in use is there again with the name typed for its tables, until it is made from the form anew", async () => {
    await shown();
    await press("Edit query");
    await form.type(editor(), MINE);
    await press("Use query");
    await form.type(form.one('[id="osm-name"]'), "trees");
    await CLOSES[1][1](); await shown();
    expect([offers("↺ Regenerate from form"), form.props(form.one('[id="osm-name"]')).value]).toEqual([true, "trees"]);
    await press("Edit query");
    expect(written()).toBe(MINE);
    await press("Cancel"); await press("↺ Regenerate from form");
    await CLOSES[1][1](); await shown();
    expect(offers("↺ Regenerate from form")).toBe(false);
  });

  it("belongs to its map, and to the account", async () => {
    await shown();
    await press("Edit query");
    await form.type(editor(), MINE);
    await CLOSES[1][1](); await shown("m2");
    expect(written()).toBeNull();
    await CLOSES[1][1]();
    closePrivateState(); openPrivateState("bo");
    await shown();
    expect(written()).toBeNull();
  });

  it("the query of the form alone is made anew each time", async () => {
    await shown();
    await press("Edit query");
    await CLOSES[1][1](); await shown();
    expect(written()).toBeNull();
  });
});

describe("an import of it", () => {
  const shown = async () => {
    await form.render(<OsmPane place="data " onTableCreated={vi.fn()} />);
    await drawnArea();
  };
  const imported = async (response: Response) => { imports[0].answer(response); await form.settle(); };
  const begun = async () => {
    await shown();
    await press("Edit query");
    await form.type(editor(), MINE);
    await press("Use query");
    await press("Import as table");
    expect(imports[0].body.ql).toBe(MINE);
    await form.render(null);
  };

  it("leaves nothing behind once it is stored, also with the window closed meanwhile", async () => {
    await begun();
    await imported(Response.json({ tables: [] }));
    await shown();
    expect(offers("↺ Regenerate from form")).toBe(false);
  });

  it("that fails leaves the query", async () => {
    await begun();
    await imported(Response.json({ error: { code: "overpass_failed", message: "The query is wrong." } }, { status: 400 }));
    await shown();
    expect(offers("↺ Regenerate from form")).toBe(true);
  });

  it("does not take a query with it that was typed after it began", async () => {
    await begun();
    await shown();
    await press("Edit query");
    await form.type(editor(), `${MINE} // more`);
    await imported(Response.json({ tables: [] }));
    await form.render(null); await shown();
    expect(written()).toBe(`${MINE} // more`);
  });
});
