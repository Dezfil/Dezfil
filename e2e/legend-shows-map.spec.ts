// The legend and the map say the same, where only a laid-out page can tell:
// a long title leaves its variable's name whole, the colors of clusters stand
// between the numbers that the bubbles on the map have, also after zooming,
// and an icon in the legend is an image that loads. Which lines a legend has
// for each map type is held by the unit suite.
//
// Environment: the documented gate (isolated server, fresh data dir).
// Run with DEZFIL_BASE_URL at the server.
import { expect, test, type Page } from "@playwright/test";
import { addLayer, createMap, patchLayer, patchMap, publishMap, routeHouse, seedCsv } from "./support";

const run = Date.now().toString(36);
const table = `stops_${run}`;
const TITLE = "Passengers at the stops of the city by the last count";
/** Two crowds of 30 and 12 stops, 40 km apart, and one stop alone. */
const csv = ["passengers_per_day,lon,lat",
  ...Array.from({ length: 30 }, (_, i) => `${i * 10},${13 + (i % 6) * 0.001},${52 + Math.floor(i / 6) * 0.001}`),
  ...Array.from({ length: 12 }, (_, i) => `${i * 10},${13.6 + (i % 6) * 0.001},${52 + Math.floor(i / 6) * 0.001}`),
  "5,13.3,52.3"].join("\n");

const legend = (page: Page) => page.locator("[data-map-legend]");
/** The two ends of the colors, as the legend writes them. */
const ends = (page: Page) => legend(page).locator('[class*="rampAxis"] span').allTextContents();

test("a legend beside its map, in the builder and on the published page", async ({ page, context }) => {
  await routeHouse(context, { basemapStyleStub: true });
  await page.goto("/maps");
  await seedCsv(page, table, csv);
  const map = await createMap(page, `legend and map ${run}`);
  const sql = `SELECT *, ST_Point(lon, lat) AS geometry FROM "${table}"`;
  const clusters = await addLayer(page, map, "Stops", sql);
  await patchLayer(page, clusters, { viz: { type: "cluster", radiusPx: 40, color: { fn: "count" }, showCounts: true }, legendTitle: TITLE });
  const icons = await addLayer(page, map, "Buses", sql);
  await patchLayer(page, icons, { viz: { type: "icon", glyph: "bus" } });
  await patchMap(page, map, { viewport: { lng: 13.3, lat: 52.1, zoom: 8 } });
  const token = await publishMap(page, map);

  for (const path of [`/maps/${map}`, `/v/${token}`]) {
    await page.goto(path);
    await expect.poll(() => ends(page), { message: `the clusters' numbers on ${path}` }).toEqual(["1", "30"]);

    // Every line of a title and of the names lies inside its own box, and
    // that inside the card: none is cut.
    const cut = await legend(page).evaluate((card) => {
      const edge = card.getBoundingClientRect().right;
      return [...card.querySelectorAll<HTMLElement>('[class*="title"] > *, [class*="attr"]')].filter((el) => {
        const text = document.createRange();
        text.selectNodeContents(el);
        const box = el.getBoundingClientRect();
        return box.right > edge || [...text.getClientRects()].some((line) => line.right > box.right + 4);
      }).map((el) => el.textContent);
    });
    expect(cut).toEqual([]);

    const sign = legend(page).locator("[data-legend-icon]");
    await expect(sign).toHaveCount(1);
    const image = await sign.evaluate((el) => /url\("([^"]+)"\)/.exec(getComputedStyle(el).maskImage)?.[1]);
    expect((await page.request.get(image!)).status()).toBe(200);
  }

  // Closer in, the crowds fall apart into single stops and the ends follow:
  // all are alike, and one number says it.
  await page.goto(`/maps/${map}`);
  await expect.poll(() => ends(page)).toEqual(["1", "30"]);
  await patchMap(page, map, { viewport: { lng: 13.0025, lat: 52.002, zoom: 15 } });
  await page.reload();
  await expect.poll(() => ends(page)).toEqual(["1"]);
});
