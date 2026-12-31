// A layer of which one sees only the outlines is read on its lines, whether its
// areas have no fill or one that is too faint. The pointer reads what one sees
// inside of them: the layer below. A drawn shape is still chosen by a click anywhere inside of it.
//
// Environment: the documented gate (isolated server, fresh data dir).
// Run with DEZFIL_BASE_URL at the server.
import { expect, test, type Page } from "@playwright/test";
import { addLayer, createMap, patchLayer, patchMap, publishMap, readLayer, routeHouse, seedFile } from "./support";

test.use({ viewport: { width: 1280, height: 800 } });

const run = Date.now().toString(36);
const square = (west: number, east: number, properties: object) => ({ type: "Feature", properties, geometry: { type: "Polygon", coordinates: [[[west, 0], [east, 0], [east, 1], [west, 1], [west, 0]]] } });
const VIEW = { lng: 1, lat: 0.5, zoom: 8, pitch: 0, bearing: 0 };
/** A degree is that many pixels wide at this zoom. */
const DEGREE = (512 * 2 ** VIEW.zoom) / 360;
const OUTLINE = { fillOpacity: 0, strokeWidth: 1, strokeOpacity: 1, stroke: { r: 20, g: 20, b: 20, a: 1 } };

const tooltip = (page: Page) => page.locator("[data-map-tooltip]");
/** Where a longitude is on a published page, on a line through the squares off their middle. */
const at = (lng: number, beside = 0) => [640 + (lng - VIEW.lng) * DEGREE + beside, 330] as const;

async function outlined(page: Page, layer: string, fillOpacity = 0) {
  const { style } = await readLayer<{ style: object }>(page, layer);
  await patchLayer(page, layer, { style: { ...style, ...OUTLINE, fillOpacity } });
}

for (const fill of [0, 0.02]) test(`outlines over a fill of ${fill} answer on their lines, and the layer below inside of them`, async ({ page, context }) => {
  await routeHouse(context, { basemapStyleStub: true });
  await page.goto("/maps");
  const file = async (name: string, features: object[]) => (await seedFile(page, `${name}_${fill * 100}_${run}.geojson`, JSON.stringify({ type: "FeatureCollection", features }), "application/geo+json")).name;
  const map = await createMap(page, `outlines ${fill} ${run}`);
  await patchMap(page, map, { viewport: VIEW });
  const counts = await addLayer(page, map, "Counts", `SELECT * FROM "${await file("counts", [square(0, 2, { collisions: 47 })])}"`);
  const districts = await addLayer(page, map, "Districts", `SELECT * FROM "${await file("districts", [square(0, 1, { district: "Westend" }), square(1, 2, { district: "Ostend" })])}"`);
  await patchLayer(page, counts, { tooltip: ["collisions"], popup: ["collisions"] });
  await patchLayer(page, districts, { tooltip: ["district"], popup: ["district"] });
  await outlined(page, districts, fill);
  await page.goto(`/v/${await publishMap(page, map)}`);
  await expect(page.locator(".maplibregl-canvas")).toBeVisible();

  await expect(async () => {
    await page.mouse.move(...at(0.4));
    await page.mouse.move(...at(0.5));
    await expect(tooltip(page)).toHaveText("Collisions47", { timeout: 1000 });
  }).toPass({ timeout: 20_000 });
  // Nothing is lit where the layer below is read, and on a line not the area.
  const inside = async () => (await page.screenshot({ clip: { x: at(0.75)[0], y: 330, width: 4, height: 4 } })).toString("base64");
  await page.mouse.move(5, 5);
  await expect(tooltip(page)).toHaveCount(0);
  const plain = await inside();
  // On the line, and a finger's shake beside it.
  for (const beside of [0, -4, 4]) {
    await page.mouse.move(...at(0, beside));
    await expect(tooltip(page), `${beside} pixels beside the line`).toHaveText("DistrictWestend");
  }
  expect(await inside(), "the area is lit with its line").toBe(plain);

  await page.mouse.click(...at(0.5));
  await expect(page.getByRole("group", { name: "Counts", exact: true })).toContainText("47");
  await page.mouse.click(...at(2));
  await expect(page.getByRole("group", { name: "Ostend", exact: true })).toContainText("Districts");
});

test("a drawn shape of outlines is chosen by a click inside of it", async ({ page, context }) => {
  await routeHouse(context, { basemapStyleStub: true });
  await page.goto("/maps");
  const map = await createMap(page, `drawn outlines ${run}`);
  await patchMap(page, map, { viewport: VIEW });
  await page.evaluate(async function readThenWriteSetup({ id, feature }) {
    const shown = await (await fetch(`/api/maps/${id}`, { cache: "no-store" })).json();
    const made = await fetch(`/api/maps/${id}/sketches`, { method: "POST", headers: { "content-type": "application/json", "X-Edit-Revision": shown.editRevision }, body: JSON.stringify({ feature }) });
    if (!made.ok) throw new Error(await made.text());
  }, { id: map, feature: { kind: "polygon", geometry: square(0.5, 1.5, {}).geometry } });
  const layer = await page.evaluate(async (id) => (await (await fetch(`/api/maps/${id}`)).json()).layers[0].id as string, map);
  await outlined(page, layer);
  await page.goto(`/maps/${map}`);
  const stage = (await page.locator("[data-drag-canvas]").boundingBox())!;
  await expect(async () => {
    await page.mouse.click(stage.x + stage.width / 2 + 60, stage.y + stage.height / 2 - 60);
    await expect(page.getByRole("button", { name: "Move vertex 1" })).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 20_000 });
});

test("a click beside an outline chooses the shape it lies in, not the outline it only reaches", async ({ page, context }) => {
  await routeHouse(context, { basemapStyleStub: true });
  await page.goto("/maps");
  const map = await createMap(page, `drawn neighbors ${run}`);
  await patchMap(page, map, { viewport: VIEW });
  // The outline lies on the other shape, in a layer of its own above it.
  const draw = (west: number, east: number) => page.evaluate(async ({ id, feature }) => {
    const shown = await (await fetch(`/api/maps/${id}`, { cache: "no-store" })).json();
    const made = await fetch(`/api/maps/${id}/sketches`, { method: "POST", headers: { "content-type": "application/json", "X-Edit-Revision": shown.editRevision }, body: JSON.stringify({ feature }) });
    if (!made.ok) throw new Error(await made.text());
    const known = new Set(shown.layers.map((layer: { id: string }) => layer.id));
    return (await (await fetch(`/api/maps/${id}`, { cache: "no-store" })).json()).layers.find((layer: { id: string }) => !known.has(layer.id)).id as string;
  }, { id: map, feature: { kind: "polygon", geometry: square(west, east, {}).geometry } });
  await draw(0.2, 1.8);
  await outlined(page, await draw(0.6, 1.2));
  await page.goto(`/maps/${map}`);
  const stage = (await page.locator("[data-drag-canvas]").boundingBox())!;
  const middle = stage.x + stage.width / 2;
  /** The longitudes the corners of the chosen shape stand at. */
  const chosen = async (lng: number, beside = 0) => {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: /^Move vertex/ })).toHaveCount(0);
    await page.mouse.click(middle + (lng - VIEW.lng) * DEGREE + beside, stage.y + stage.height / 2 - 60);
    await expect(page.getByRole("button", { name: /^Move vertex/ })).toHaveCount(4, { timeout: 1500 });
    const xs = await page.getByRole("button", { name: /^Move vertex/ }).evaluateAll((all) => all.map((one) => { const box = one.getBoundingClientRect(); return box.x + box.width / 2; }));
    return [Math.min(...xs), Math.max(...xs)].map((x) => Math.round(((x - middle) / DEGREE + VIEW.lng) * 10) / 10);
  };
  await expect(async () => { expect(await chosen(0.9)).toEqual([0.6, 1.2]); }).toPass({ timeout: 20_000 });
  expect(await chosen(1.5)).toEqual([0.2, 1.8]);
  expect(await chosen(1.2, 4)).toEqual([0.2, 1.8]);
  expect(await chosen(1.2, -4)).toEqual([0.6, 1.2]);
});
