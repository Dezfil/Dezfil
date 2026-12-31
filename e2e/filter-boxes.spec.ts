// Two bounds typed one after the other, as people type them: the second one is
// written while the first is still being saved. Both are on the page and both
// are stored, whether the server answers at once or late, and a text that is
// no date stays with the reason.
//
// Environment: the documented gate (isolated server, fresh data dir).
// Run with DEZFIL_BASE_URL at the server.
import { expect, test, type Page } from "@playwright/test";
import { addLayer, createMap, patchLayer, readLayer, routeHouse, saveSettled, seedCsv } from "./support";

const run = Date.now().toString(36);
const table = `hours_${run}`;
const csv = ["hour,happened,lon,lat", ...Array.from({ length: 24 }, (_, hour) =>
  `${hour},2025-${String(1 + (hour % 12)).padStart(2, "0")}-${hour < 12 ? "01" : "28"} 08:00:00,${13.3 + hour * 0.01},52.5`)].join("\n");
const WHOLE = [
  { kind: "range", field: "hour", min: 0, max: 23 },
  { kind: "timerange", field: "happened", min: "2025-01-01T08:00:00", max: "2025-12-28T08:00:00" },
];
const box = (page: Page, name: string) => page.getByRole(name.startsWith("hour") ? "spinbutton" : "textbox", { name, exact: true });

test.beforeEach(async ({ context }) => { await routeHouse(context, { basemapStyleStub: true }); });

for (const [speed, late] of [["at once", 0], ["late", 700]] as const) {
  test(`both bounds stay as they are typed where the server answers ${speed}`, async ({ page }) => {
    await page.goto("/maps");
    const name = `${table}_${late}`;
    await seedCsv(page, name, csv);
    const map = await createMap(page, `filter boxes ${run} ${late}`);
    const layer = await addLayer(page, map, "Hours", `SELECT *, ST_Point(lon, lat) AS geometry FROM "${name}"`);
    await patchLayer(page, layer, { filters: WHOLE });
    await page.route(/\/api\/layers\/[^/]+$/, async (route) => {
      if (late && route.request().method() === "PATCH") await new Promise((done) => setTimeout(done, late));
      await route.continue();
    });
    await page.goto(`/maps/${map}`);
    await page.getByRole("button", { name: /^Hours/ }).click();
    const section = page.getByRole("button", { name: /^Filters/ });
    if (await section.getAttribute("aria-expanded") === "false") await section.click();

    const types = async (first: string, low: string, high: string) => {
      await box(page, first).click();
      await page.keyboard.press("ControlOrMeta+A");
      for (const text of [low, high]) {
        await page.keyboard.type(text, { delay: 70 });
        await page.keyboard.press("Tab");
      }
    };
    const stored = async () => (await readLayer<{ filters: object[] }>(page, layer)).filters;

    await types("hour minimum", "12", "18");
    await expect(box(page, "hour maximum")).toHaveValue("18");
    await expect.poll(stored).toEqual([{ ...WHOLE[0], min: 12, max: 18 }, WHOLE[1]]);
    await saveSettled(page);
    await expect(box(page, "hour minimum")).toHaveValue("12");
    await expect(box(page, "hour maximum")).toHaveValue("18");

    await types("happened start", "2025-03-01", "30 Jun 2025");
    await expect.poll(stored).toEqual([{ ...WHOLE[0], min: 12, max: 18 }, { ...WHOLE[1], min: "2025-03-01", max: "2025-06-30T23:59:59.999999" }]);
    await saveSettled(page);
    await expect(box(page, "happened start")).toHaveValue("1 Mar 2025");
    await expect(box(page, "happened end")).toHaveValue("30 Jun 2025");

    await types("happened start", "quatsch", "");
    await expect(box(page, "happened start")).toHaveValue("quatsch");
    await expect(box(page, "happened start")).toHaveAccessibleDescription("This date cannot be read. Type it like 15 Jun 2025 or 2025-06-15.");
  });
}
