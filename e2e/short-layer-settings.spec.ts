// Short layer settings: the choice in Settings › Appearance › Extras, and the
// layer panel under it. One person turns it on beside a map that is open in
// another tab of the same browser: the map follows without a load, shows only
// the types that fit each layer with the reason, and starts the sections
// rarely changed closed, each with what is set. It goes back with Reset, a
// refused write changes nothing, and nobody else's panel or published page
// knows of it.
//
// Environment: the documented gate (isolated server, fresh data dir).
// Run with DEZFIL_BASE_URL at the server.
import { test, expect, type Locator, type Page } from "@playwright/test";
import { isAllowedConsoleError } from "./console-allowlist";
import { rootLook, setLook } from "./look-evidence";
import { closeAll, createMapWithLayer, invitePerson, runTag, type Person } from "./sharing-support";
import { routeHouse, trackConsole } from "./support";

test.use({ viewport: { width: 1440, height: 1000 } });

const STOPS = "SELECT * FROM (VALUES ('Harbor', 1, ST_Point(13.40, 52.50)), ('Market', 2, ST_Point(13.42, 52.52))) AS t(name, lines, geometry)";
const PARKS = "SELECT 'Garden' AS name, ST_MakeEnvelope(13.38, 52.48, 13.44, 52.53) AS geometry";
const ROADS = "SELECT 'Quay' AS name, ST_GeomFromText('LINESTRING(13.38 52.48, 13.44 52.53)') AS geometry";
const EVERY_TYPE = ["Points", "Arc", "Line", "Cluster", "Icon", "Hex bins", "Grid", "Heatmap"];

const panel = (page: Page) => page.getByRole("tabpanel", { name: "Layers" });
const heads = (page: Page) => panel(page).locator("section > button[aria-expanded]");
/** The sections as a screen reader names them, an open one with a plus. */
const sections = async (page: Page) => {
  const out: string[] = [];
  for (const head of await heads(page).all()) {
    // The parts stand beside each other, so the name has a space before its commas.
    const name = (await head.ariaSnapshot()).match(/button "([^"]*)"/)![1].replaceAll(" ,", ",");
    out.push(`${(await head.getAttribute("aria-expanded")) === "true" ? "+" : ""}${name}`);
  }
  return out;
};
const why = (page: Page) => page.locator("[data-types-missing]");
const type = (page: Page, name: string) => panel(page).getByRole("button", { name, exact: true });
const openLayer = async (page: Page, id: string) => {
  await page.locator(`[data-layer-select="${id}"]`).click();
  await expect(heads(page).first()).toBeVisible({ timeout: 30_000 });
};

test("the choice reaches an open map at once, goes back, and is one person's alone", async ({ browser, request, baseURL }) => {
  const people: Person[] = [];
  try {
    const tag = runTag();
    const ada = await invitePerson(browser, request, baseURL!, "Ada", tag);
    const bo = await invitePerson(browser, request, baseURL!, "Bo", tag);
    people.push(ada, bo);
    await routeHouse(ada.context, { basemapStyleStub: true });
    const { id: mapId, layers: [stops, parks, roads] } = await createMapWithLayer(ada, "Short settings", [
      { name: "Stops", sql: STOPS }, { name: "Parks", sql: PARKS }, { name: "Roads", sql: ROADS },
    ]);
    const map = await ada.context.newPage();
    const errors = trackConsole(map);
    await map.goto(`/maps/${mapId}`);
    await openLayer(map, stops);

    await test.step("an account that never picked has the whole panel", async () => {
      await expect.poll(() => sections(map)).toEqual(["+Visualization", "+Fill", "+Outline", "+Label", "+Filters", "+Tooltip", "+Pop-up"]);
      for (const name of EVERY_TYPE) await expect(type(map, name)).toBeVisible();
      await expect(why(map)).toHaveCount(0);
    });

    const settings = await ada.context.newPage();
    await settings.goto("/settings/appearance");
    const choice = settings.getByRole("radiogroup", { name: "Short layer settings" });
    const [off, on] = ["Off", "On"].map((name) => choice.getByRole("radio", { name, exact: true }));
    await expect(off).toBeChecked();
    await expect(choice).toHaveAccessibleDescription("In the map builder: a layer shows only the types that fit it, and the sections you rarely change start closed.");
    // A mark on the map's document: it lives only while the page is not loaded again.
    await map.evaluate(() => { (window as { __same?: boolean }).__same = true; });
    const same = () => map.evaluate(() => (window as { __same?: boolean }).__same === true);

    await test.step("on, by keyboard: the map in the other tab follows with no load", async () => {
      // A key pressed before React has the choice in hand is forgotten.
      await expect.poll(() => off.evaluate((el) => Object.keys(el).some((key) => key.startsWith("__reactProps$")))).toBe(true);
      await off.focus();
      await settings.keyboard.press("ArrowRight");
      await expect(on).toBeChecked();
      await expect(on).toBeFocused();
      await expect(settings.locator("#set-layer-panel").getByRole("status")).toHaveText("Saved");
      await expect.poll(async () => (await sections(map)).slice(0, 2)).toEqual(["+Visualization", "+Fill"]);
      // Points start without an outline.
      expect((await sections(map)).slice(2)).toEqual(["Outline, None", "Label, None", "Filters, None", "Tooltip, Automatic", "Pop-up, Automatic"]);
      await expect(why(map)).toHaveText("Arc and Line need an origin and a destination.");
      await expect(type(map, "Arc")).toHaveCount(0);
      expect(await same()).toBe(true);
    });

    await test.step("areas and lines show the type they have, and lines start with their stroke open", async () => {
      await openLayer(map, parks);
      await expect(why(map)).toHaveText("The other types need points.");
      await expect(type(map, "Polygons")).toBeVisible();
      await expect(type(map, "Heatmap")).toHaveCount(0);
      await openLayer(map, roads);
      await expect(type(map, "Path")).toBeVisible();
      await expect.poll(async () => (await sections(map)).slice(0, 2)).toEqual(["+Visualization", "+Stroke"]);
    });

    await test.step("a picked type keeps the others in their places", async () => {
      await openLayer(map, stops);
      await type(map, "Hex bins").click();
      await expect(type(map, "Hex bins")).toHaveAttribute("data-active", "true");
      await expect(why(map)).toHaveText("Arc and Line need an origin and a destination.");
      await expect(type(map, "Cluster")).toBeEnabled();
      await type(map, "Points").click();
      await expect(type(map, "Points")).toHaveAttribute("data-active", "true");
    });

    await test.step("what a person opened stays open, whatever the setting says", async () => {
      await heads(map).filter({ hasText: "Label" }).click();
      await expect.poll(() => sections(map)).toContain("+Label");
      await settings.getByRole("button", { name: "Reset to defaults: Extras" }).click();
      await expect(off).toBeChecked();
      await expect.poll(async () => (await sections(map)).every((name) => name.startsWith("+"))).toBe(true);
      await settings.getByRole("button", { name: "Undo reset to defaults: Extras" }).click();
      await expect.poll(async () => (await sections(map)).filter((name) => name.startsWith("+"))).toEqual(["+Visualization", "+Fill", "+Label"]);
      expect(await same()).toBe(true);
    });

    await test.step("changed while the map shows its widgets, it is right for the layer opened after", async () => {
      const throughWidgets = async (pick: Locator) => {
        await map.getByRole("tab", { name: "Widgets" }).click();
        await expect(heads(map)).toHaveCount(0);
        await pick.click();
        await expect(settings.locator("#set-layer-panel").getByRole("status")).toHaveText("Saved");
        await map.getByRole("tab", { name: "Layers" }).click();
        await expect(heads(map).first()).toBeVisible();
      };
      await throughWidgets(off);
      await expect.poll(async () => (await sections(map)).every((name) => name.startsWith("+"))).toBe(true);
      await throughWidgets(on);
      await expect.poll(async () => (await sections(map)).filter((name) => name.startsWith("+"))).toEqual(["+Visualization", "+Fill", "+Label"]);
      expect(await same()).toBe(true);
    });

    await test.step("a refused write says why in the row and changes no panel", async () => {
      await settings.route("**/api/settings", (route) => route.request().method() === "PATCH"
        ? route.fulfill({ status: 400, json: { error: { code: "invalid_request", message: "look.layerPanel: Expected one of full, short." } } })
        : route.continue());
      await off.click();
      await expect(settings.locator("#set-layer-panel")).toContainText("Expected one of full, short.");
      for (const page of [settings, map]) expect(await rootLook(page)).toEqual({ "data-look-layerpanel": "short" });
      await settings.unroute("**/api/settings");
    });

    await test.step("it comes with the account to a fresh load, and to nobody else", async () => {
      await map.goto(`/maps/${mapId}`);
      expect(await rootLook(map)).toEqual({ "data-look-layerpanel": "short" });
      expect((await (await bo.api.get("/api/settings")).json()).look.layerPanel).toBe("full");
      const theirs = await bo.context.newPage();
      await theirs.goto("/maps");
      expect(await rootLook(theirs)).toEqual({});
    });
    for (const err of errors) expect(isAllowedConsoleError(err.text, err.url), err.text).toBe(true);
  } finally {
    await closeAll(people);
  }
});

test("a long value is cut with its whole text in a hint, in the light and in the dark", async ({ browser, request, baseURL }) => {
  const people: Person[] = [];
  try {
    const ada = await invitePerson(browser, request, baseURL!, "Ada", runTag());
    people.push(ada);
    await routeHouse(ada.context, { basemapStyleStub: true });
    await setLook(ada.api, { layerPanel: "short" });
    const long = ["the name of the street", "the name of the district", "the year it was built"];
    const { id: mapId, layers: [layer] } = await createMapWithLayer(ada, "Long values", [
      { name: "Stops", sql: `SELECT 'a' AS "${long[0]}", 'b' AS "${long[1]}", 1990 AS "${long[2]}", ST_Point(13.4, 52.5) AS geometry` },
    ]);
    const page = await ada.context.newPage();
    for (const theme of ["light", "dark"] as const) {
      await page.addInitScript((value) => localStorage.setItem("dezfil-theme", value), theme);
      await page.goto(`/maps/${mapId}?layer=${layer}`);
      if (theme === "light") {
        for (const [at, field] of long.entries()) {
          const head = heads(page).filter({ hasText: "Filters" });
          if ((await head.getAttribute("aria-expanded")) === "false") await head.click();
          await panel(page).getByRole("button", { name: "+ Add filter" }).click();
          await panel(page).getByRole("button", { name: new RegExp(field) }).click();
          await expect(panel(page).getByRole("button", { name: "Remove filter" })).toHaveCount(at + 1);
        }
        await page.reload();
      }
      const filters = heads(page).filter({ hasText: "Filters" });
      await expect(filters).toHaveAccessibleName(new RegExp(`^Filters ?, 3 filters ?, ${long.join(", ")}$`), { timeout: 30_000 });
      await expect(filters).toHaveAttribute("data-hint", long.join(", "));
      expect(await filters.evaluate((el) => el.scrollWidth <= el.clientWidth), "the row does not overflow").toBe(true);
    }
  } finally {
    await closeAll(people);
  }
});
