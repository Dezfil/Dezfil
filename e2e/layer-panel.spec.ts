// The layer panel's own ground: an open layer's row stays at the top of the
// panel while its settings are scrolled, a filter on values says how many it
// keeps, and a layer still being read says so in its row.
//
// - The row at the top, for the first, the middle and the last layer of the
//   list: at its place at rest, under the tabs in the middle and at the end
//   of its settings, every control of it hit where it is drawn, and its
//   picture the same whatever is scrolled under it, under Glass, Liquid and
//   Paper in both themes. A row without a ground of its own fails on that
//   picture.
// - What the keyboard reaches backwards is never under the row; a name is
//   typed in it; it is dragged from there; and closed from there it stays.
// - The same on a phone, where the panel is the card over the map.
//
// Environment: the documented gate (isolated server, fresh data dir).
// Run with DEZFIL_BASE_URL at the server.
import { test, expect, type Browser, type Page } from "@playwright/test";
import { setLook } from "./look-evidence";
import { closeAll, createMapWithLayer, invitePerson, runTag } from "./sharing-support";
import { layerSaveArrived, routeHouse } from "./support";

const WIDE = { width: 1440, height: 800 };
test.use({ viewport: WIDE });

const sql = (at: number) => `SELECT * FROM (VALUES ${["bus", "tram", "ferry", "metro", "night bus", "taxi", "train", "bike", "car", "lift", "horse", "sled"]
  .map((kind, i) => `('${kind}', ${i}, ST_Point(${13.3 + at / 50 + i / 60}, ${52.5 + (i % 3) / 60}))`).join(", ")}) AS t(kind, riders, geometry)`;
const NAMES = ["Harbor stops", "Market stops", "Garden stops"];

const panel = (page: Page) => page.getByRole("tabpanel", { name: "Layers" });
const rowOf = (page: Page, id: string) => page.locator(`[data-layer-list] li:has([data-layer-select="${id}"]) > div`).first();
const label = (page: Page, id: string) => page.locator(`[data-layer-select="${id}"]`);
// Both read at once: the panel still moves a little while a page opens.
const top = (page: Page, id: string) => rowOf(page, id).evaluate((row) =>
  Math.round(row.getBoundingClientRect().top - row.closest('[role="tabpanel"]')!.getBoundingClientRect().top));
const scrollBy = (page: Page, by: number) => panel(page).evaluate((el, y) => { el.scrollTop += y; }, by);
const settingsBottom = (page: Page, id: string) => page.locator(`[data-layer-list] li:has([data-layer-select="${id}"]) [data-no-dnd] section`).last();

async function world(browser: Browser, admin: Parameters<typeof invitePerson>[1], baseURL: string) {
  const person = await invitePerson(browser, admin, baseURL, "Ada", runTag());
  await routeHouse(person.context, { basemapStyleStub: true });
  const map = await createMapWithLayer(person, "Rows at the top", NAMES.map((name, at) => ({ name, sql: sql(at) })));
  const page = await person.context.newPage();
  // Drawn top first: the last one added heads the list.
  return { person, page, mapId: map.id, layers: [...map.layers].reverse() };
}
async function openLayer(page: Page, mapId: string, id: string) {
  await page.goto(`/maps/${mapId}?layer=${id}`);
  await expect(page.getByRole("button", { name: "Pop-up", exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(label(page, id)).toContainText("12 features", { timeout: 30_000 });
  await panel(page).evaluate((el) => { el.scrollTop = 0; });
}
/** Which controls of the row are not hit at their own middle. A phone's rows have no grip. */
const reached = (page: Page, id: string) => rowOf(page, id).evaluate((row) => [...row.querySelectorAll("button")].map((button) => {
  const box = button.getBoundingClientRect();
  return box.width === 0 || button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)) ? "" : button.getAttribute("aria-label") ?? button.textContent;
}).filter(Boolean));

for (const look of ["glass", "liquid", "paper"] as const) for (const theme of ["light", "dark"] as const) {
  test(`an open layer's row stands at the top with nothing showing through (${look}, ${theme})`, async ({ browser, request, baseURL }) => {
    const { person, page, mapId, layers } = await world(browser, request, baseURL!);
    try {
      await setLook(person.api, { panels: look });
      await page.addInitScript((value) => localStorage.setItem("dezfil-theme", value), theme);
      for (const [at, id] of layers.entries()) {
        await openLayer(page, mapId, id);
        const rest = await top(page, id);
        expect(rest, "at rest the row is where it was").toBeGreaterThanOrEqual(14);
        await expect(rowOf(page, id)).not.toHaveAttribute("data-at-top", "");
        await scrollBy(page, rest + 240);
        await expect(rowOf(page, id)).toHaveAttribute("data-at-top", "");
        expect(await top(page, id), `${NAMES.length - at} under the tabs, in the middle`).toBe(0);
        expect(await reached(page, id)).toEqual([]);
        // Out of the way of a hover, so only what is under the row could change its picture.
        await page.mouse.move(WIDE.width - 200, WIDE.height / 2);
        const seen = await rowOf(page, id).screenshot({ animations: "disabled" });
        for (const by of [37, 61, 90]) {
          await scrollBy(page, by);
          expect((await rowOf(page, id).screenshot({ animations: "disabled" })).equals(seen), `${by}px further the row looks the same`).toBe(true);
        }
        // At the end of its settings the row is still there, and the next layer under them.
        await settingsBottom(page, id).evaluate((el) => el.scrollIntoView({ block: "end" }));
        expect(await top(page, id), "at the end of its settings").toBe(0);
        expect(await reached(page, id)).toEqual([]);
      }
    } finally {
      await closeAll([person]);
    }
  });
}

test("the keyboard is never led under the row, and a name is typed in it", async ({ browser, request, baseURL }) => {
  const { person, page, mapId, layers } = await world(browser, request, baseURL!);
  try {
    const id = layers[1];
    await openLayer(page, mapId, id);
    await page.getByRole("button", { name: "Pop-up", exact: true }).focus();
    for (let step = 0; step < 60; step += 1) {
      await page.keyboard.press("Shift+Tab");
      const place = await page.evaluate((layer) => {
        const on = document.activeElement!, row = document.querySelector(`[data-layer-select="${layer}"]`)!.closest("li")!.firstElementChild!;
        if (row.contains(on) || !row.parentElement!.contains(on)) return null;
        return { what: on.getAttribute("aria-label") ?? on.textContent, under: row.getBoundingClientRect().bottom - on.getBoundingClientRect().top };
      }, id);
      if (place === null) break;
      expect(place.under, `${place.what} is under the row`).toBeLessThanOrEqual(0);
    }
    await expect(rowOf(page, id).locator("button:focus")).toHaveCount(1);

    await scrollBy(page, 400);
    expect(await top(page, id)).toBe(0);
    await label(page, id).dblclick();
    const name = page.getByRole("textbox", { name: "Layer name" });
    await expect(name).toHaveValue("Market stops");
    await name.fill("Market piers");
    // The field stands where the name was, so the row is found by it.
    expect(await name.evaluate((el) => Math.round(el.closest("li")!.firstElementChild!.getBoundingClientRect().top - el.closest('[role="tabpanel"]')!.getBoundingClientRect().top)),
      "while the name is typed").toBe(0);
    const saved = layerSaveArrived(page);
    await name.press("Enter");
    await saved;
    await expect(label(page, id)).toContainText("Market piers");
  } finally {
    await closeAll([person]);
  }
});

test("closed from the top the row stays in view, and so does a row pressed far down the panel", async ({ browser, request, baseURL }) => {
  const { person, page, mapId, layers } = await world(browser, request, baseURL!);
  try {
    for (const id of layers) {
      await openLayer(page, mapId, id);
      await scrollBy(page, 500);
      expect(await top(page, id)).toBe(0);
      await label(page, id).click();
      await expect(page.getByRole("button", { name: "Pop-up", exact: true })).toHaveCount(0);
      const row = (await rowOf(page, id).boundingBox())!, box = (await panel(page).boundingBox())!;
      expect(row.y, "the row is in view").toBeGreaterThanOrEqual(box.y - 1);
      expect(row.y + row.height).toBeLessThanOrEqual(box.y + box.height);
    }
    // The first layer is open and scrolled away; the second is pressed. With
    // the first one's settings gone it stands no lower than its place in the list.
    await openLayer(page, mapId, layers[0]);
    await rowOf(page, layers[1]).evaluate((el) => el.scrollIntoView({ block: "start" }));
    await label(page, layers[1]).click();
    await expect(page.getByRole("button", { name: "Pop-up", exact: true })).toHaveCount(1);
    const now = await top(page, layers[1]);
    expect(now).toBeGreaterThanOrEqual(0);
    expect(now).toBeLessThan(120);
  } finally {
    await closeAll([person]);
  }
});

test("a row is dragged from the top, under the pointer", async ({ browser, request, baseURL }) => {
  const { person, page, mapId, layers } = await world(browser, request, baseURL!);
  try {
    const id = layers[0];
    await openLayer(page, mapId, id);
    await scrollBy(page, 600);
    expect(await top(page, id)).toBe(0);
    const grip = (await rowOf(page, id).getByRole("button", { name: /^Reorder / }).boundingBox())!;
    const from = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, from.y + 12, { steps: 4 });
    const floating = page.locator("body > div").locator("[class*=floating]");
    await expect(floating).toBeVisible();
    await expect.poll(async () => {
      const box = (await floating.boundingBox())!;
      return box.y <= from.y + 12 && from.y + 12 <= box.y + box.height;
    }, "the dragged copy is under the pointer").toBe(true);
    const second = (await rowOf(page, layers[1]).boundingBox())!;
    await page.mouse.move(from.x, second.y + second.height / 2 + 6, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => ((await (await person.api.get(`/api/maps/${mapId}`)).json()).layers as { id: string }[]).map((layer) => layer.id).reverse())
      .toEqual([layers[1], id, layers[2]]);
  } finally {
    await closeAll([person]);
  }
});

test("on a phone the row stands at the top of the card, and closes there", async ({ browser, request, baseURL }) => {
  const { person, page, mapId, layers } = await world(browser, request, baseURL!);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/maps/${mapId}`);
    await page.getByRole("tab", { name: "Layers" }).click();
    for (const id of [layers[0], layers[2]]) {
      await expect(label(page, id)).toContainText("12 features", { timeout: 30_000 });
      await label(page, id).click();
      await expect(page.getByRole("button", { name: "Pop-up", exact: true })).toHaveCount(1);
      await rowOf(page, id).evaluate((el) => el.scrollIntoView({ block: "start" }));
      await scrollBy(page, 300);
      expect(await top(page, id)).toBe(0);
      expect(await reached(page, id)).toEqual([]);
      const seen = await rowOf(page, id).screenshot({ animations: "disabled" });
      await scrollBy(page, 53);
      expect((await rowOf(page, id).screenshot({ animations: "disabled" })).equals(seen)).toBe(true);
      await label(page, id).click();
      await expect(page.getByRole("button", { name: "Pop-up", exact: true })).toHaveCount(0);
      await expect(label(page, id)).toBeInViewport({ ratio: 1 });
    }
  } finally {
    await closeAll([person]);
  }
});

test("a filter says how many values it keeps, and a closed Filters section how many filters there are", async ({ browser, request, baseURL }) => {
  const { person, page, mapId, layers } = await world(browser, request, baseURL!);
  try {
    await openLayer(page, mapId, layers[0]);
    const filters = panel(page).getByRole("button", { name: /^Filters/ });
    await panel(page).getByRole("button", { name: "+ Add filter" }).click();
    await panel(page).getByRole("button", { name: /kind$/ }).click();
    const kept = panel(page).getByRole("status").filter({ hasText: "Keeps" });
    await expect(kept).toHaveText("Keeps 12 of 12 values");
    await panel(page).getByRole("checkbox", { name: "ferry", exact: true }).click();
    await expect(kept).toHaveText("Keeps 11 of 12 values");
    await panel(page).getByRole("textbox", { name: "Search kind values" }).fill("bus");
    await expect(kept, "what is searched for changes nothing").toHaveText("Keeps 11 of 12 values");
    await panel(page).getByRole("button", { name: "None", exact: true }).click();
    await expect(kept).toHaveText("Keeps 9 of 12 values");
    await filters.click();
    await expect(filters).toContainText("Filters · 1");
    await expect(filters).toHaveAccessibleName(/^Filters ?, 1 filter$/);
  } finally {
    await closeAll([person]);
  }
});

test("a layer still being read says Loading in its row, then its count", async ({ browser, request, baseURL }) => {
  const { person, page, mapId, layers } = await world(browser, request, baseURL!);
  try {
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/api/layers/*/render", async (route) => { await held; await route.continue(); });
    await page.goto(`/maps/${mapId}`);
    for (const id of layers) await expect(label(page, id)).toContainText("Loading…", { timeout: 30_000 });
    release();
    for (const id of layers) await expect(label(page, id)).toContainText("12 features", { timeout: 30_000 });
    await expect(panel(page).getByText("Loading…")).toHaveCount(0);
  } finally {
    await closeAll([person]);
  }
});
