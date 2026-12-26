// A layer too big to be sent whole is drawn from tiles, and those begin at
// zoom 0. A map in a low frame stands under zoom 0 when it shows the whole
// world: a phone on its side, a low embed. The tiles are drawn there too, on
// every surface a person opens.
//
// Run against a fresh scratch instance with DEZFIL_RENDER_CAP_FEATURES=2000.
import { test, expect, type Browser, type Page } from "@playwright/test";
import { imageDefinition, openRender, paintedCamera, startCameraBasemap } from "./camera-bounds-support";
import { addLayer, createMap, patchLayer, patchMap, publishMap, routeHouse } from "./support";
import { phone } from "./small-screen-support";

const UPRIGHT = { width: 390, height: 844 };
const SIDE = { width: 844, height: 390 };
const LOW_EMBED = { width: 800, height: 240 };

/** 2,451 points, over the 2,000 a layer may send whole, from edge to edge of the world. */
const WORLD_SQL = `SELECT ST_Point(-175 + (r.i % 57) * 6.25, -70 + floor(r.i / 57) * 3.3) AS geometry FROM range(0, 2451) AS r(i)`;
const MARK = { r: 245, g: 45, b: 105, a: 1 };

let mapId = "";
let token = "";

test.beforeAll(async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  const { context, page } = await author(browser, baseURL!, { width: 1280, height: 800 });
  await page.goto("/maps");
  mapId = await createMap(page, "Under zoom 0");
  const layerId = await addLayer(page, mapId, "Quakes", WORLD_SQL);
  await patchLayer(page, layerId, {
    style: { fill: { type: "constant", color: MARK }, fillOpacity: 1, opacity: 1, stroke: MARK, strokeOpacity: 1, strokeWidth: 0, pointRadius: 4 },
  });
  // The builder makes the tiles; the map has no view of its own, so each frame shows all of the data.
  await page.goto(`/maps/${mapId}`);
  await expect(page.getByRole("button", { name: /^Quakes/ })).toContainText("features · tiled", { timeout: 90_000 });
  token = await publishMap(page, mapId);
  await context.close();
});

/** The signed-in author, in a window of this size. */
async function author(browser: Browser, baseURL: string, viewport: { width: number; height: number }) {
  const context = await browser.newContext({ baseURL, viewport, storageState: ".claude/browser-auth.json", extraHTTPHeaders: { origin: new URL(baseURL).origin } });
  await routeHouse(context, { basemapStyleStub: true });
  return { context, page: await context.newPage() };
}

/** The share of the map in the layer's own colour. */
const marks = async (page: Page) => page.evaluate(async ({ png, mark }) => {
  const image = new Image();
  image.src = `data:image/png;base64,${png}`;
  await image.decode();
  const flat = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
  const ink = flat.getContext("2d")!;
  ink.drawImage(image, 0, 0);
  const { data } = ink.getImageData(0, 0, flat.width, flat.height);
  let found = 0;
  for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - mark.r) + Math.abs(data[i + 1] - mark.g) + Math.abs(data[i + 2] - mark.b) < 60) found += 1;
  return found / (data.length / 4);
}, { png: (await page.locator("canvas#deckgl-overlay").screenshot()).toString("base64"), mark: MARK });
const zoom = async (page: Page) => (await paintedCamera(page.locator("[data-map-camera]").first())).zoom;

/** The layer is drawn, and the map stands where the case needs it to. */
async function expectDrawn(page: Page, where: string, under0: boolean) {
  await expect(page.locator("canvas#deckgl-overlay")).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => marks(page), { message: `${where}: the tiled points are drawn`, timeout: 20_000 }).toBeGreaterThan(0.01);
  const at = await zoom(page);
  expect(at < 0, `${where}: the map stands at zoom ${at}`).toBe(under0);
}

for (const [name, frame, query, under0] of [
  ["a published page on a phone on its side", SIDE, "", true],
  ["a published page on a phone upright", UPRIGHT, "", false],
  ["a low embed", LOW_EMBED, "?embed=1", true],
] as const) {
  test(`${name} draws a tiled layer`, async ({ browser, baseURL }) => {
    const { context, page } = await phone(browser, baseURL!, frame);
    try {
      await page.goto(`/v/${token}${query}`);
      await expectDrawn(page, name, under0);
    } finally {
      await context.close();
    }
  });
}

test("the builder in a low window draws a tiled layer", async ({ browser, baseURL }) => {
  const { context, page } = await author(browser, baseURL!, SIDE);
  try {
    await page.goto(`/maps/${mapId}`);
    await expectDrawn(page, "the builder", true);
  } finally {
    await context.close();
  }
});

// Exports and the pictures on map cards are photographs of one page. They
// are framed at zoom 0 or above; the page itself draws what it is asked.
test("the page the server photographs draws a tiled layer", async ({ browser, baseURL }) => {
  const basemap = await startCameraBasemap();
  const { context, page } = await author(browser, baseURL!, { width: 512, height: 390 });
  try {
    await page.goto("/maps");
    await patchMap(page, mapId, { customBasemap: { url: basemap.url, name: "Flat ground", force: true } });
    await openRender(page, mapId, imageDefinition({ lng: 0, lat: 0, zoom: -0.3, pitch: 0, bearing: 0 }, 390));
    await expectDrawn(page, "the photographed page", true);
  } finally {
    await context.close();
    await basemap.close();
  }
});
