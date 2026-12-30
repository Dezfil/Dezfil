// Where the area of an import starts in Add layer, in a real window: it grows
// while it opens, and a map of the world has open sea in its middle. Nothing
// is asked of Overture Maps or OpenStreetMap.
//
// Environment: the documented gate (isolated server, fresh data dir).
// Run with DEZFIL_BASE_URL at the server.
import { expect, test, type Page } from "@playwright/test";
import { closeAll, createMapWithLayer, invitePerson, runTag, type Person } from "./sharing-support";
import { routeHouse, trackConsole } from "./support";
import { isAllowedConsoleError } from "./console-allowlist";

test.use({ viewport: { width: 1440, height: 900 } });

const PACIFIC = { lng: -166.3, lat: -9.3, zoom: 0.86, pitch: 0, bearing: 0 };
const FRANCE = [-5.1, 41.3, 9.6, 51.1];

const line = (page: Page) => page.locator("[data-area-line]");
const corners = (page: Page) => page.getByRole("dialog", { name: "Add layer" }).locator("[data-corner]");

async function openSource(page: Page, map: string, source: string) {
  await page.goto(`/maps/${map}`);
  await page.getByRole("button", { name: "Add layer", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add layer" });
  await dialog.getByRole("button", { name: source }).click();
  return dialog;
}

test("a map of the world starts on the data, or asks to come closer, and never starts too big", async ({ browser, request, baseURL }) => {
  const people: Person[] = [];
  try {
    const ada = await invitePerson(browser, request, baseURL!, "Ada", runTag());
    people.push(ada);
    let area: number[] | null = null;
    await routeHouse(ada.context, {
      basemapStyleStub: true,
      handler: async (route) => {
        const { pathname } = new URL(route.request().url());
        if (pathname === "/api/imports/start-area") { await route.fulfill({ json: { area } }); return true; }
        if (pathname === "/api/imports/overture/divisions/countries") { await route.fulfill({ json: { countries: [] } }); return true; }
        if (pathname === "/api/imports/overture/releases") { await route.fulfill({ json: { releases: ["2026-08.0"], latest: "2026-08.0" } }); return true; }
        return false;
      },
    });
    const { id } = await createMapWithLayer(ada, "The Pacific", [{ name: "Quakes", sql: "SELECT ST_Point(-170, -15) AS geometry" }]);
    const moved = await ada.api.patch(`/api/maps/${id}`, { data: { viewport: PACIFIC } });
    expect(moved.ok(), await moved.text()).toBe(true);
    const page = await ada.context.newPage();
    const errors = trackConsole(page);

    for (const source of ["Overture Maps", "OpenStreetMap"]) {
      await test.step(`${source}: without data it asks to come closer`, async () => {
        area = null;
        await openSource(page, id, source);
        await expect(line(page).locator("b")).toHaveText("Zoom in to choose an area");
        await expect(corners(page)).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Import as table", exact: true })).toBeDisabled();
      });
      await test.step(`${source}: with data it starts there, within one import, once the window has its size`, async () => {
        area = FRANCE;
        const dialog = await openSource(page, id, source);
        await expect(corners(page)).toHaveCount(4);
        // The window has stopped growing.
        let width = 0;
        await expect.poll(async () => { const before = width; width = (await dialog.boundingBox())!.width; return before === width; }, { intervals: [250] }).toBe(true);
        const [limit, most] = source === "OpenStreetMap" ? [10_000, "10,000"] : [25_000, "25,000"];
        const said = line(page).locator("b");
        await expect(said).toHaveText(new RegExp(`^[\\d,]+ of up to ${most} km²$`));
        const chosen = Number((await said.textContent())!.split(" ")[0].replaceAll(",", ""));
        expect(chosen).toBeGreaterThan(limit * 0.95);
      });
    }
    for (const err of errors) expect(isAllowedConsoleError(err.text, err.url), err.text).toBe(true);
  } finally {
    await closeAll(people);
  }
});
