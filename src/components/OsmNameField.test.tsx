import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OsmPane } from "./OsmPane";
import { NAME_LABEL, NAME_NOTE } from "./OsmNameField";
import { mountForm } from "./testing/field-host";
import { SignedIn } from "./sharing/signed-in";

/** What an OpenStreetMap import's tables will be called, said before it runs. */
const probes = vi.hoisted(() => ({ shape: null as ((shape: unknown) => void) | null, change: null as ((text: string) => void) | null }));
vi.mock("next/dynamic", () => ({
  default: () => function Lazy(props: { onShape?: (shape: unknown) => void; onChange?: (text: string) => void }) {
    if (props.onShape) probes.shape = props.onShape; else probes.change = props.onChange!;
    return null;
  },
}));

const mine = { displayName: "Ada", sqlName: "ada" }, theirs = { displayName: "Bo", sqlName: "bo" };
let page: ReturnType<typeof mountForm>;
let tables: () => Response;
let sent: Record<string, unknown>[];
beforeEach(() => {
  sent = [];
  tables = () => Response.json([
    { name: "osm_restaurant_points", owner: mine }, { name: "osm_restaurant_lines", owner: theirs },
  ]);
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    if (init?.body) sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return input === "/api/tables" ? tables() : new Promise<Response>(() => {});
  }));
  page = mountForm();
});
afterEach(() => { page.unmount(); vi.unstubAllGlobals(); });

async function open() {
  await page.render(<SignedIn account={mine}><OsmPane onTableCreated={() => {}} /></SignedIn>);
  await page.settle();
}
const field = () => page.one("[id=\"osm-name\"]");
const names = () => page.all("li").map((one) => one.textContent);
/** What stands beside the field's name for somebody who hears the page. */
const said = () => page.document.getElementById(field().getAttribute("aria-describedby")!)!.textContent;

it("names the three tables under the field, a number where one's own has the name", async () => {
  await open();
  expect(page.all("label").map((one) => one.textContent)).toContain(NAME_LABEL);
  expect(names()).toEqual(["osm_restaurant_points_2", "osm_restaurant_lines", "osm_restaurant_polygons"]);
  expect(said()).toBe(`${NAME_NOTE}${names().join("")}`);
});

it("follows what is typed, and names them without a name too", async () => {
  await open();
  await page.type(field(), "Cafés Köln");
  expect(names()).toEqual(["cafes_koln_points", "cafes_koln_lines", "cafes_koln_polygons"]);
  await page.type(field(), "");
  expect(names()[1]).toBe("osm_restaurant_lines");
});

it("leaves the names out while the tables could not be read", async () => {
  tables = () => new Response(null, { status: 503 });
  await open();
  expect(names()).toEqual([]);
  expect(said()).toBe(NAME_NOTE);
});

it("is there for a query of one's own, and can be used", async () => {
  await open();
  await act(async () => probes.shape!({ kind: "bbox", bbox: [13.3, 52.45, 13.35, 52.5] }));
  await page.press(page.button("Edit query"));
  await act(async () => probes.change!("nwr[shop]({{bbox}});out geom;"));
  await page.press(page.button("Use query"));
  expect(field().closest("[inert]"), "the field is not switched off with the form").toBeNull();
  expect(page.one("[aria-label=\"Add a tag filter\"]").closest("[inert]")).not.toBeNull();
  await page.type(field(), "");
  expect(names()).toEqual(["osm_import_points", "osm_import_lines", "osm_import_polygons"]);
  await page.type(field(), "shops");
  expect(names()).toEqual(["shops_points", "shops_lines", "shops_polygons"]);
  await page.press(page.button("Import as table"));
  expect(sent.at(-1)).toMatchObject({ name: "shops" });
});
