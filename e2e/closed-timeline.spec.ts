// A timeline that is closed still filters its layer, and the map says so: the
// row outside the window stays away, a line names the dates that show, also
// after a reload, and both ways back are on the line. Another filter of the
// layer and the published page keep out of it.
//
// Environment: the documented gate (isolated server, fresh data dir).
// Run with DEZFIL_BASE_URL at the server.
import { expect, test, type Page } from "@playwright/test";
import { addLayer, createMap, mapShot, patchLayer, patchMap, publishMap, readLayer, routeHouse, saveSettled, seedCsv } from "./support";
import { targetColorCount } from "./png-probes";

const run = Date.now().toString(36);
const table = `crashes_${run}`;
/** One crash inside the window, one before it, and one that another filter keeps away. */
const csv = ["place,area,happened,lon,lat",
  "inside,north,2025-03-01 08:00:00,13.35,52.5",
  "before,north,2025-01-10 08:00:00,13.45,52.5",
  "south,south,2025-03-02 08:00:00,13.40,52.55"].join("\n");
const COLORS = { inside: [220, 30, 30], before: [30, 60, 220], south: [20, 160, 60] } as const;
const filters = [
  { kind: "timerange", field: "happened", min: "2025-02-14T00:00:00", max: null },
  { kind: "values", field: "area", values: ["north"] },
];

/** The same three places, a minute before a day, in its last one and on the
 * midnight after it. */
const nights = ["place,area,happened,lon,lat",
  "before,north,2025-08-06 23:59:00,13.35,52.5",
  "inside,north,2025-08-07 23:59:30,13.45,52.5",
  "south,north,2025-08-08 00:00:00,13.40,52.55"].join("\n");

/** Which of the three rows are on the map. */
async function drawn(page: Page, published = false): Promise<string[]> {
  const shot = published ? await page.screenshot() : await mapShot(page), there: string[] = [];
  for (const [place, color] of Object.entries(COLORS)) if (await targetColorCount(page, shot, color) > 60) there.push(place);
  return there;
}
const line = (page: Page) => page.getByRole("status").filter({ hasText: "Crashes shows only dates" });

/** A map of the three places, each in its color. */
async function crashes(page: Page, name: string, rows: string, held: object[]) {
  await seedCsv(page, name, rows);
  const map = await createMap(page, `${name} map`);
  const layer = await addLayer(page, map, "Crashes", `SELECT *, ST_Point(lon, lat) AS geometry FROM "${name}"`);
  const { style } = await readLayer<{ style: object }>(page, layer);
  await patchLayer(page, layer, { filters: held, style: { ...style, fillOpacity: 1, pointRadius: 14, strokeWidth: 0, fill: {
    type: "categorical", attribute: "place", palette: "custom", other: { r: 120, g: 120, b: 120, a: 1 },
    map: Object.entries(COLORS).map(([value, [r, g, b]]) => ({ value, color: { r, g, b, a: 1 } })) } } });
  await patchMap(page, map, { viewport: { lng: 13.4, lat: 52.52, zoom: 10.5 } });
  return { map, layer };
}

test("a closed timeline names its dates, opens again and gives all dates back", async ({ page, context }) => {
  await routeHouse(context, { basemapStyleStub: true });
  await page.goto("/maps");
  const { map, layer } = await crashes(page, table, csv, filters);
  await patchMap(page, map, { timeline: { layerId: layer, field: "happened", speed: 1 } });
  const token = await publishMap(page, map);

  await page.goto(`/maps/${map}`);
  await page.getByRole("button", { name: "Hide timeline" }).click();
  await saveSettled(page);
  for (const again of [false, true]) {
    if (again) await page.reload();
    await expect(line(page)).toContainText("Crashes shows only dates from 14 Feb 2025.");
    await expect.poll(() => drawn(page)).toEqual(["inside"]);
  }

  await line(page).getByRole("button", { name: "Show all dates" }).click();
  await expect(line(page)).toHaveCount(0);
  await expect.poll(() => drawn(page)).toEqual(["inside", "before"]);
  await saveSettled(page);
  expect((await readLayer<{ filters: object[] }>(page, layer)).filters).toEqual([{ ...filters[0], min: null }, filters[1]]);

  await page.getByRole("button", { name: /^Undo/ }).first().click();
  await expect(line(page)).toContainText("from 14 Feb 2025.");
  await expect.poll(() => drawn(page)).toEqual(["inside"]);
  expect((await readLayer<{ filters: object[] }>(page, layer)).filters).toEqual(filters);

  await page.goto(`/v/${token}`);
  await expect(page.locator(".maplibregl-canvas")).toBeVisible();
  await expect.poll(() => drawn(page, true)).toEqual(["inside"]);

  await page.goto(`/maps/${map}`);
  await line(page).getByRole("button", { name: "Open timeline" }).click();
  await expect(page.getByTestId("timeline")).toBeVisible();
  await expect(line(page)).toHaveCount(0);
  await expect.poll(() => drawn(page)).toEqual(["inside"]);
});

test("a day typed as the end shows all of that day, and nothing of the next", async ({ page, context }) => {
  await routeHouse(context, { basemapStyleStub: true });
  await page.goto("/maps");
  const { map, layer } = await crashes(page, `nights_${run}`, nights, [{ kind: "timerange", field: "happened", min: "2025-08-07", max: null }]);
  await page.goto(`/maps/${map}`);
  await expect.poll(() => drawn(page)).toEqual(["inside", "south"]);
  await page.getByRole("button", { name: /^Crashes/ }).click();
  const section = page.getByRole("button", { name: /^Filters/ }), end = page.getByRole("textbox", { name: "happened end", exact: true });
  if (await section.getAttribute("aria-expanded") === "false") await section.click();
  await end.fill("7 Aug 2025");
  await end.press("Tab");
  await saveSettled(page);
  expect((await readLayer<{ filters: object[] }>(page, layer)).filters).toMatchObject([{ min: "2025-08-07", max: "2025-08-07T23:59:59.999999" }]);
  await expect(end).toHaveValue("7 Aug 2025");
  await expect(line(page)).toContainText("from 7 Aug 2025 to 7 Aug 2025.");
  await expect.poll(() => drawn(page)).toEqual(["inside"]);
});
