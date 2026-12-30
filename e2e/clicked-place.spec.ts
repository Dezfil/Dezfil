// What a click on the map says and shows: a card with the place's own title,
// its layer and its numbers as a reader writes them, and a dark line around
// the place that comes and goes with the card. The green wash belongs to the
// place under the pointer, never to the clicked one, and leaves with the
// pointer.
//
// Two districts side by side, each in a plain color of its own, so where they
// are drawn is read from the picture.
import { expect, test, type Page } from "@playwright/test";
import { addLayer, createMap, patchLayer, patchMap, publishMap, routeHouse, seedFile } from "./support";

test.use({ viewport: { width: 1280, height: 800 } });

interface Color { r: number; g: number; b: number }
const WEST: Color = { r: 200, g: 60, b: 40 };
const EAST: Color = { r: 40, g: 90, b: 200 };
/** The mark's dark line. */
const DARK: Color = { r: 36, g: 50, b: 48 };

const district = (lng: number, properties: Record<string, unknown>) => ({
  type: "Feature",
  properties,
  geometry: { type: "Polygon", coordinates: [[[lng, 0], [lng + 1, 0], [lng + 1, 1], [lng, 1], [lng, 0]]] },
});
const more = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`note_${i}`, `n${i}`]));
const districts = [
  district(0, { name: "Westend", population: 385748, code: 10115, ...more }),
  district(1, { name: "Ostend", population: 9120, code: 10245, ...more }),
];

let mapId = "";
let layerId = "";
let token = "";

test.beforeEach(async ({ context, page }) => {
  await routeHouse(context, { basemapStyleStub: true });
  if (mapId) return;
  await page.goto("/maps");
  const { name } = await seedFile(page, `districts_${Date.now()}.geojson`, JSON.stringify({ type: "FeatureCollection", features: districts }), "application/geo+json");
  mapId = await createMap(page, "Two districts");
  await patchMap(page, mapId, { viewport: { lng: 1, lat: 0.5, zoom: 8, pitch: 0, bearing: 0 } });
  layerId = await addLayer(page, mapId, "Districts", `SELECT * FROM "${name}"`);
  await patchLayer(page, layerId, {
    inLegend: false,
    tooltip: ["name", "population"],
    popup: ["name", "population", "code"],
    style: {
      fill: {
        type: "categorical", attribute: "name", palette: "vivid",
        map: [{ value: "Westend", color: { ...WEST, a: 1 } }, { value: "Ostend", color: { ...EAST, a: 1 } }],
        other: { r: 180, g: 180, b: 180, a: 1 },
      },
      opacity: 1, fillOpacity: 1, stroke: { ...WEST, a: 1 }, strokeOpacity: 1, strokeWidth: 0, pointRadius: 6,
    },
  });
  token = await publishMap(page, mapId);
});

interface Box { left: number; top: number; right: number; bottom: number }

/** Where a district is on the page, by its color, once it stands still. In
 * the builder only on the map: the layer's row has a stripe of the colors. */
async function drawnAt(page: Page, color: Color): Promise<Box> {
  const from = page.url().includes("/maps/") ? Math.ceil((await page.locator("[data-drag-canvas]").boundingBox())!.x) : 0;
  let last = "";
  let box: Box | null = null;
  await expect.poll(async () => {
    const png = (await page.screenshot()).toString("base64");
    box = await page.evaluate(async ({ png, color, from }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const flat = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
      const ink = flat.getContext("2d")!;
      ink.drawImage(image, 0, 0);
      const { data } = ink.getImageData(0, 0, flat.width, flat.height);
      const found = { left: Infinity, top: Infinity, right: -1, bottom: -1 };
      for (let i = 0; i < data.length; i += 4) {
        if (Math.abs(data[i] - color.r) + Math.abs(data[i + 1] - color.g) + Math.abs(data[i + 2] - color.b) > 6) continue;
        const x = (i / 4) % flat.width;
        if (x < from) continue;
        const y = Math.floor(i / 4 / flat.width);
        found.left = Math.min(found.left, x);
        found.right = Math.max(found.right, x);
        found.top = Math.min(found.top, y);
        found.bottom = Math.max(found.bottom, y);
      }
      return found.right - found.left > 100 ? found : null;
    }, { png, color, from });
    const now = JSON.stringify(box);
    const still = box !== null && now === last;
    last = now;
    return still;
  }, { timeout: 60_000, intervals: [300] }).toBe(true);
  return box!;
}

const middle = ({ left, top, right, bottom }: Box) => ({ x: (left + right) / 2, y: (top + bottom) / 2 });

/** Which of a patch's rows are in this color from end to end. */
async function rowsIn(page: Page, clip: { x: number; y: number; width: number; height: number }, { r, g, b }: Color): Promise<number> {
  const png = (await page.screenshot({ clip })).toString("base64");
  return page.evaluate(async ({ png, color }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const flat = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
    const ink = flat.getContext("2d")!;
    ink.drawImage(image, 0, 0);
    let rows = 0;
    for (let y = 0; y < flat.height; y++) {
      const { data } = ink.getImageData(0, y, flat.width, 1);
      let whole = true;
      for (let i = 0; i < data.length; i++) if (i % 4 < 3 && Math.abs(data[i] - color[i % 4]) > 24) whole = false;
      if (whole) rows += 1;
    }
    return rows;
  }, { png, color: [r, g, b] });
}

/** The rows of a color along a district's lower edge, which its card, over
 * its middle, leaves free: from 4 pixels inside of it to 4 outside. */
const alongTheEdge = (page: Page, box: Box, color: Color) =>
  rowsIn(page, { x: box.left + 30, y: box.bottom - 3, width: box.right - box.left - 60, height: 8 }, color);

/** Whether a patch off a district's middle has the district's own color. */
const hasOwnColor = async (page: Page, box: Box, color: Color) =>
  (await rowsIn(page, { x: box.left + 30, y: box.bottom - 60, width: 20, height: 20 }, color)) === 20;

test("a click on a published map says which place it is, and draws a line around it until the card goes", async ({ page }) => {
  await page.goto(`/v/${token}`);
  const west = await drawnAt(page, WEST);
  const east = await drawnAt(page, EAST);
  expect(await alongTheEdge(page, west, DARK)).toBe(0);

  await page.mouse.click(middle(west).x, middle(west).y);
  const card = page.getByRole("group", { name: "Westend", exact: true });
  await expect(card).toBeVisible();
  // The layer, the title, and the other fields by names in words: a number
  // with its commas, a code as it is.
  await expect(card).toHaveText(/^Districts\s*Westend\s*Population\s*385,748\s*Code\s*10115$/);
  await expect.poll(() => alongTheEdge(page, west, DARK)).toBeGreaterThan(0);
  expect(await hasOwnColor(page, west, WEST), "the clicked place keeps its color").toBe(true);
  // The pointer moves on inside of it.
  await page.mouse.move(middle(west).x + 40, middle(west).y + 60, { steps: 4 });
  await page.waitForTimeout(300);
  expect(await hasOwnColor(page, west, WEST), "and has it under a moving pointer").toBe(true);

  // Another place: the card and the line move there.
  await page.mouse.click(middle(east).x, middle(east).y);
  await expect(page.getByRole("group", { name: "Ostend", exact: true })).toContainText("9120");
  await expect(card).toHaveCount(0);
  await expect.poll(() => alongTheEdge(page, east, DARK)).toBeGreaterThan(0);
  expect(await alongTheEdge(page, west, DARK)).toBe(0);

  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Close pop-up" })).toHaveCount(0);
  await expect.poll(() => alongTheEdge(page, east, DARK)).toBe(0);
});

test("the green wash leaves with the pointer", async ({ page }) => {
  await page.goto(`/maps/${mapId}`);
  const east = await drawnAt(page, EAST);
  await page.mouse.move(middle(east).x, middle(east).y);
  await expect.poll(() => hasOwnColor(page, east, EAST)).toBe(false);
  const add = (await page.getByRole("button", { name: "Add layer", exact: true }).boundingBox())!;
  await page.mouse.move(add.x + add.width / 2, add.y + add.height / 2);
  await expect.poll(() => hasOwnColor(page, east, EAST)).toBe(true);
});

test("hiding the layer closes the card about one of its places", async ({ page }) => {
  await page.goto(`/maps/${mapId}`);
  const west = await drawnAt(page, WEST);
  await page.mouse.click(middle(west).x, middle(west).y);
  const close = page.getByRole("button", { name: "Close pop-up" });
  await expect(close).toBeVisible();
  await page.getByRole("button", { name: "Hide layer" }).click();
  await expect(close).toHaveCount(0);
  await page.getByRole("button", { name: "Show layer" }).click();
  await drawnAt(page, WEST);
  await expect(close).toHaveCount(0);
});

test("a card with more than the map has room for scrolls by the keyboard", async ({ page }) => {
  await page.goto("/maps");
  await patchLayer(page, layerId, { popup: ["name", ...Object.keys(more)] });
  await page.setViewportSize({ width: 1280, height: 420 });
  await page.goto(`/v/${token}`);
  const west = await drawnAt(page, WEST);
  await page.mouse.click(middle(west).x, middle(west).y);
  const card = page.getByRole("group", { name: "Westend", exact: true });
  await expect(card).toBeVisible();
  const map = (await page.locator("[data-map-camera]").boundingBox())!;
  expect((await card.boundingBox())!.height).toBeLessThanOrEqual(map.height);
  const list = card.locator("[tabindex='0']");
  await list.focus();
  await page.keyboard.press("End");
  await expect.poll(() => list.evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 1)).toBe(true);
  expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
});
