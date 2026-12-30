// The button that hides a map's tooltips and brings them back, with a real
// pointer over a real map: in the builder it is this browser's choice and no
// edit of the map; on the published page it starts as the author has it. A
// click opens the pop-up either way. A layer whose own tooltip is off shows
// none, whatever the button says.
import { expect, test, type Page } from "@playwright/test";
import { readThenWriteRequestSetup } from "./edit-basis";
import { addLayer, createMap, patchLayer, patchMap, publishMap, readLayer, routeHouse, saveSettled, seedFile, trackConsole } from "./support";

test.use({ viewport: { width: 1280, height: 800 } });

/** One area over the whole view, so the pointer is on it wherever it is. */
const everywhere = {
  type: "FeatureCollection",
  features: [{ type: "Feature", properties: { name: "Westend", population: 385748 }, geometry: { type: "Polygon", coordinates: [[[-20, -20], [20, -20], [20, 20], [-20, 20], [-20, -20]]] } }],
};

const tooltip = (page: Page) => page.locator("[data-map-tooltip]");
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** Moves the pointer about on the map until the map has answered it: the hand
 * is there with and without a tooltip. */
async function pointAtMap(page: Page): Promise<void> {
  let step = 0;
  await expect.poll(async () => {
    step = (step + 1) % 8;
    await page.mouse.move(700 + step * 6, 420 + step * 3);
    return page.locator(".maplibregl-canvas").evaluate((canvas) => (canvas as HTMLElement).style.cursor);
  }, { timeout: 60_000, intervals: [200] }).toBe("pointer");
}

async function clickOpensPopUp(page: Page): Promise<void> {
  await page.mouse.click(720, 440);
  const card = page.getByRole("group", { name: "Westend" });
  await expect(card).toContainText("385,748");
  await card.getByRole("button", { name: "Close pop-up" }).click();
  await expect(card).toHaveCount(0);
}

test("tooltips go and come by their button, and a click opens the pop-up either way", async ({ page, context }) => {
  const errors = trackConsole(page);
  await routeHouse(context, { basemapStyleStub: true });
  await page.goto("/maps");
  const { name } = await seedFile(page, `everywhere_${Date.now()}.geojson`, JSON.stringify(everywhere), "application/geo+json");
  const mapId = await createMap(page, "One district");
  await patchMap(page, mapId, { viewport: { lng: 0, lat: 0, zoom: 7, pitch: 0, bearing: 0 } });
  const layerId = await addLayer(page, mapId, "Districts", `SELECT * FROM "${name}"`);
  await patchLayer(page, layerId, { tooltip: ["name"], inLegend: false });
  const token = await publishMap(page, mapId);
  const revision = async () => ((await (await page.request.get(`/api/maps/${mapId}`)).json()) as { editRevision: string }).editRevision;

  await test.step("in the builder, under Fit to data", async () => {
    await page.goto(`/maps/${mapId}`);
    await pointAtMap(page);
    await expect(tooltip(page)).toHaveText("NameWestend");
    await saveSettled(page);
    const before = await revision();
    const fit = (await button(page, "Fit to data").boundingBox())!, hide = (await button(page, "Hide tooltips").boundingBox())!;
    expect([hide.x, hide.y > fit.y, hide.y - fit.y < 60]).toEqual([fit.x, true, true]);

    await button(page, "Hide tooltips").click();
    await pointAtMap(page);
    await expect(tooltip(page)).toHaveCount(0);
    await clickOpensPopUp(page);
    expect(await revision()).toBe(before);
  });

  await test.step("as it was left, after a reload", async () => {
    await page.reload();
    await pointAtMap(page);
    await expect(button(page, "Show tooltips")).toBeVisible();
    await expect(tooltip(page)).toHaveCount(0);
  });

  await test.step("a published page goes by its author's word, not by the author's own choice in the app", async () => {
    await page.goto(`/v/${token}`);
    await pointAtMap(page);
    await expect(tooltip(page)).toHaveText("NameWestend");
    await button(page, "Hide tooltips").click();
    await pointAtMap(page);
    await expect(tooltip(page)).toHaveCount(0);
    await clickOpensPopUp(page);
    // The reader's choice is for this visit.
    await page.reload();
    await pointAtMap(page);
    await expect(tooltip(page)).toHaveText("NameWestend");
  });

  const publish = async (viewerControls: object) =>
    expect((await readThenWriteRequestSetup(page.request, `/api/maps/${mapId}`, () => ({ method: "POST", path: `/api/maps/${mapId}/publish`, options: { data: { viewerControls } } }))).status()).toBe(201);

  await test.step("published with tooltips off, a reader can turn them on, also in an embed", async () => {
    await publish({ tooltips: false });
    for (const address of [`/v/${token}`, `/v/${token}?embed=1`]) {
      await page.goto(address);
      await pointAtMap(page);
      await expect(tooltip(page)).toHaveCount(0);
      await button(page, "Show tooltips").click();
      await pointAtMap(page);
      await expect(tooltip(page)).toHaveText("NameWestend");
    }
  });

  await test.step("published with tooltips off and without the button, only a click answers", async () => {
    await publish({ tooltips: false, tooltipButton: false });
    await page.goto(`/v/${token}`);
    await pointAtMap(page);
    await expect(tooltip(page)).toHaveCount(0);
    await expect(button(page, "Fit to data")).toBeVisible();
    await expect(page.getByRole("button", { name: /tooltips/ })).toHaveCount(0);
    await clickOpensPopUp(page);
  });

  await test.step("a layer's own switch turns its tooltip off, and back to its fields", async () => {
    await page.goto(`/maps/${mapId}`);
    await button(page, "Show tooltips").click();
    await pointAtMap(page);
    await expect(tooltip(page)).toHaveText("NameWestend");
    await page.getByRole("button", { name: /^Districts/ }).first().click();
    const own = page.getByRole("switch", { name: "Show tooltip" });
    await expect(own).toBeChecked();
    await own.click();
    await expect.poll(async () => (await readLayer<{ tooltip: string[] | null }>(page, layerId)).tooltip).toEqual([]);
    await pointAtMap(page);
    await expect(tooltip(page)).toHaveCount(0);
    await own.click();
    await expect.poll(async () => (await readLayer<{ tooltip: string[] | null }>(page, layerId)).tooltip).toEqual(["name"]);
    await pointAtMap(page);
    await expect(tooltip(page)).toHaveText("NameWestend");
  });

  expect(errors).toEqual([]);
});

// The button is one more in the column, wherever there is a mouse.
for (const [width, height, columns] of [[700, 900, 1], [700, 640, 2], [1280, 400, 2], [1280, 640, 1]] as const) {
  test(`at ${width} × ${height} every button of the map is on it, in ${columns === 1 ? "one column" : "two columns"}`, async ({ page, context }) => {
    await routeHouse(context, { basemapStyleStub: true });
    await page.goto("/maps");
    const mapId = await createMap(page, `Buttons ${width} ${height}`);
    await page.setViewportSize({ width, height });
    await page.goto(`/maps/${mapId}`);
    await expect(button(page, "Hide tooltips")).toBeVisible({ timeout: 30_000 });
    const left = page.locator("[data-builder-buttons=left] button");
    const map = (await page.locator("[data-drag-canvas]").boundingBox())!;
    // The stage comes in with a movement of its own.
    await expect.poll(async () => {
      const boxes = await left.evaluateAll((all) => all.map((each) => { const { x, bottom } = each.getBoundingClientRect(); return { x: Math.round(x), bottom }; }));
      return [new Set(boxes.map(({ x }) => x)).size, boxes.every(({ bottom }) => bottom <= map.y + map.height)];
    }).toEqual([columns, true]);
  });
}
