// What stands over a map in a small window: the buttons, a tall legend, five
// widgets, an open timeline, the bar for drawing, the credit and the rest.
// Each is there, and no two of them touch: in the builder at 1280 × 720 and
// 1024 × 768, and published, and embedded, in a window or a frame 480 high.
//
// Run against a fresh scratch instance.
import { test, expect, type Browser, type Page } from "@playwright/test";
import { covering, offScreen, phone, type Frame, type Part } from "./small-screen-support";
import { addLayer, createMap, patchLayer, patchMap, publishMap, seedCsv } from "./support";

const LANES = ["Avenida do Cais", "Ciclovia do Mercado", "Rua das Salinas", "Travessa Nova", "Ponte Velha", "Largo da Feira", "Without a lane"];
const DAYS = 200;
const CORNERS = ["bottom-left", "top-right", "bottom-right"] as const;
/** `drawn`: with a shape that a person drew, around all its places. */
type Kind = (typeof CORNERS)[number] | "closed" | `drawn ${(typeof CORNERS)[number]}`;
const maps = {} as Record<Kind, { mapId: string; token: string }>;

const desk = (baseURL: string) => ({ storageState: ".claude/browser-auth.json", extraHTTPHeaders: { origin: new URL(baseURL).origin }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });
const open = (browser: Browser, baseURL: string, frame: Frame, signedIn: boolean) =>
  phone(browser, baseURL, frame, signedIn ? desk(baseURL) : { isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

/** A polygon around all the stations, through the door the draw bar uses. */
const drawShape = (page: Page, mapId: string) => page.evaluate(async (id) => {
  const { editRevision } = await (await fetch(`/api/maps/${id}`, { cache: "no-store" })).json();
  const ring = [[-8.71, 38.49], [-8.59, 38.49], [-8.59, 38.56], [-8.71, 38.56], [-8.71, 38.49]];
  const answer = await fetch(`/api/maps/${id}/sketches`, {
    method: "POST", headers: { "content-type": "application/json", "X-Edit-Revision": String(editRevision) },
    body: JSON.stringify({ feature: { kind: "polygon", geometry: { type: "Polygon", coordinates: [ring] } } }),
  });
  if (!answer.ok) throw new Error(`drawing: ${answer.status} ${await answer.text()}`);
}, mapId);

/** A place on the map with no part over it, as near to its middle as there is. */
const freePlace = (page: Page) => page.evaluate(() => {
  const { left, top, right, bottom } = document.querySelector(".maplibregl-canvas")!.getBoundingClientRect();
  const off = (x: number, y: number) => Math.hypot(x - (left + right) / 2, y - (top + bottom) / 2);
  const part = "button, header, footer, [data-map-legend], [data-widget-rail], [data-testid], [data-status-bar], [data-map-credit]";
  let best: { x: number; y: number } | null = null;
  for (let y = top + 10; y < bottom; y += 10) for (let x = left + 10; x < right; x += 10)
    if ((!best || off(x, y) < off(best.x, best.y)) && !document.elementFromPoint(x, y)?.closest(part)) best = { x, y };
  if (!best) throw new Error("no place on the map is free");
  return best;
});

test.beforeAll(async ({ browser, baseURL }) => {
  test.setTimeout(240_000);
  const { context, page } = await open(browser, baseURL!, { width: 1280, height: 800 }, true);
  await page.goto("/maps");
  const table = `parts_${Date.now().toString(36)}`;
  const day = (i: number) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString();
  await seedCsv(page, table, `station,lane,riders,ts,lon,lat\n${Array.from({ length: DAYS }, (_, i) =>
    `Station ${i},${LANES[i % LANES.length]},${90 + ((i * 37) % 190) * 20},${day(i)},${(-8.7 + ((i * 0.618) % 1) * 0.1).toFixed(5)},${(38.5 + ((i * 0.381) % 1) * 0.05).toFixed(5)}`).join("\n")}\n`);
  const widget = (id: string, type: string, title: string, rest: Record<string, unknown>) =>
    ({ id, type, title, layerId: null, field: null, agg: "count", aggField: null, unit: null, note: null, format: null, visible: true, ...rest });
  for (const kind of [...CORNERS, "closed", ...CORNERS.map((corner) => `drawn ${corner}` as const)] as const) {
    const mapId = await createMap(page, `Cycling in the harbour, ${kind}`);
    const layerId = await addLayer(page, mapId, "Cycle counters", `SELECT * FROM ${table}`);
    const closed = kind === "closed";
    await patchLayer(page, layerId, {
      style: {
        fill: {
          type: "categorical", attribute: "lane", palette: "vivid",
          map: LANES.map((value, i) => ({ value, color: { r: 30 * i, g: 160 - 20 * i, b: 120, a: 0.9 } })),
          other: { r: 180, g: 180, b: 180, a: 0.9 },
        },
        opacity: 1, fillOpacity: 1, stroke: { r: 12, g: 16, b: 24, a: 1 }, strokeOpacity: 1, strokeWidth: 0, pointRadius: 5,
      },
      filters: [{ kind: "timerange", field: "ts", min: closed ? "2025-01-01T00:00:00" : null, max: closed ? "2025-03-01T00:00:00" : null }],
    });
    await patchMap(page, mapId, {
      legendCorner: closed ? "bottom-left" : kind.replace("drawn ", ""),
      ...(closed ? {} : { timeline: { layerId, field: "ts", speed: 1 } }),
      widgets: [
        widget("w-count", "formula", "Counters", { layerId, note: "Counted by hand" }),
        widget("w-lane", "category", "Lane", { layerId, field: "lane" }),
        widget("w-riders", "histogram", "Daily riders", { layerId, field: "riders" }),
        widget("w-note", "note", "About the counts", { note: "The mean of a day. A station that stood still for more than a month is left out." }),
        widget("w-again", "category", "Lane again", { layerId, field: "lane" }),
      ],
    });
    if (kind.startsWith("drawn ")) await drawShape(page, mapId);
    maps[kind] = { mapId, token: await publishMap(page, mapId) };
  }
  await context.close();
});

/** Every part as it is seen: its box, cut by what scrolls or clips it. */
const parts = (page: Page): Promise<Part[]> => page.evaluate(() => {
  const marks: [string, string][] = [
    ["buttons", "[data-builder-buttons] button, [data-published-view] [aria-label='Zoom in'], [data-published-view] [aria-label='Zoom in'] ~ button, [data-published-view] [aria-label='Basemap']"],
    ["name", "[data-published-view] header"], ["legend", "[data-map-legend]"], ["widget", "[data-widget-card]"], ["timeline", "[data-testid=timeline]"],
    ["closed timeline", "[data-testid=closed-timeline]"], ["credit", "[data-map-credit], [data-published-view] footer"], ["status line", "[data-status-bar]"],
    ["draw bar", "[data-draw-bar]"], ["picked shape", "[data-picked-shape]"], ["state card", "[data-state-card]"], ["saving", "[data-save-status-chip][data-on]"], ["notice", "[data-settle-status] > *"],
  ];
  return marks.flatMap(([group, selector]) => [...document.querySelectorAll(selector)].flatMap((el, i) => {
    if (getComputedStyle(el).visibility === "hidden") return [];
    const box = el.getBoundingClientRect();
    let { left, top, right, bottom } = box;
    for (let up = el.parentElement; up; up = up.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(up);
      if (overflowX === "visible" && overflowY === "visible") continue;
      const clip = up.getBoundingClientRect();
      left = Math.max(left, clip.left); right = Math.min(right, clip.right);
      top = Math.max(top, clip.top); bottom = Math.min(bottom, clip.bottom);
    }
    return right - left > 1 && bottom - top > 1 ? [{ name: `${group} ${el.getAttribute("aria-label") ?? i}`, group, left, top, right, bottom }] : [];
  }));
});

/** The parts at rest, once each that is to be there is. */
async function atRest(page: Page, there: string[]): Promise<Part[]> {
  await expect(page.locator(".maplibregl-canvas").first()).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-widget-rail]")).toHaveAttribute("data-values-state", "current", { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => null));
  let last = "", now: Part[] = [];
  await expect.poll(async () => {
    now = await parts(page);
    const missing = there.filter((group) => !now.some((part) => part.group === group));
    if (missing.length > 0) return `no ${missing.join(", ")}`;
    const said = JSON.stringify(now), same = said === last;
    last = said;
    return same ? "at rest" : "moving";
  }, { intervals: [300], timeout: 30_000 }).toBe("at rest");
  return now;
}

/** The words of a legend that are drawn: a tall one scrolls inside itself. */
async function scrollsInside(page: Page) {
  const legend = page.locator("[data-map-legend]").first();
  const [high, seen] = await legend.evaluate((el) => [el.scrollHeight, el.clientHeight]);
  if (high > seen + 1) expect(await legend.evaluate((el) => { el.scrollTop = 40; return el.scrollTop; })).toBeGreaterThan(0);
}

for (const [width, height] of [[1280, 720], [1024, 768]] as const) {
  for (const kind of ["bottom-left", "top-right", "bottom-right", "closed"] as const) {
    test(`in the builder at ${width} × ${height}, nothing over the map touches: ${kind}`, async ({ browser, baseURL }) => {
      const { context, page } = await open(browser, baseURL!, { width, height }, true);
      await page.goto(`/maps/${maps[kind].mapId}`);
      const there = ["buttons", "legend", "widget", "credit", "status line", kind === "closed" ? "closed timeline" : "timeline"];
      expect(covering(await atRest(page, there))).toEqual([]);
      await scrollsInside(page);
      // While drawing is on.
      await page.getByRole("button", { name: "Draw", exact: true }).click();
      const drawing = await atRest(page, [...there, "draw bar"]);
      expect(covering(drawing)).toEqual([]);
      // Under a helper, which docks at 1280 and lies over the map at 1024.
      await page.locator("[data-assistant-door]").click();
      await expect(page.locator("[data-assistant-pane]")).toBeVisible();
      const beside = await atRest(page, [...there, "draw bar"]);
      expect(covering(beside)).toEqual([]);
      const pane = (await page.locator("[data-assistant-pane]").boundingBox())!;
      const clear = kind === "bottom-left" || kind === "closed" ? ["legend", "timeline", "closed timeline", "draw bar"] : ["timeline", "draw bar"];
      for (const part of beside.filter(({ group }) => clear.includes(group))) expect(part.right, part.name).toBeLessThanOrEqual(pane.x);
      // Tools hides what stands at its side, but not the bar in use.
      await page.getByRole("button", { name: "Tools", exact: true }).click();
      await expect(page.getByPlaceholder("Search operations")).toBeVisible();
      await atRest(page, ["widget", "credit", "draw bar"]);
      await page.locator("[data-draw-bar]").getByRole("button", { name: "Done", exact: true }).click({ trial: true });
      await context.close();
    });
  }

  for (const corner of CORNERS) {
    test(`in the builder at ${width} × ${height}, nothing touches the line about a drawn shape: ${corner}`, async ({ browser, baseURL }) => {
      const { context, page } = await open(browser, baseURL!, { width, height }, true);
      await page.goto(`/maps/${maps[`drawn ${corner}`].mapId}`);
      const there = ["buttons", "legend", "widget", "credit", "status line", "timeline"];
      await atRest(page, there);
      const free = await freePlace(page);
      await expect(async () => {
        await page.mouse.click(free.x, free.y);
        await expect(page.locator("[data-picked-shape]")).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 30_000 });
      const now = await atRest(page, [...there, "picked shape"]);
      expect(covering(now)).toEqual([]);
      // All of it is there to read and to press.
      const line = page.locator("[data-picked-shape]");
      expect(await line.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
      await line.getByRole("button", { name: "Done" }).click();
      await expect(line).toHaveCount(0);
      await context.close();
    });
  }
}

for (const [width, height] of [[1280, 720], [1024, 768]] as const) {
  test(`in the builder at ${width} × ${height}, the card of a map that waits for a reload touches nothing`, async ({ browser, baseURL }) => {
    const { context, page } = await open(browser, baseURL!, { width, height }, true);
    const { mapId } = maps["bottom-left"], there = ["buttons", "legend", "widget", "credit", "status line", "timeline"];
    await page.goto(`/maps/${mapId}`);
    await atRest(page, there);
    await page.getByRole("button", { name: "Draw", exact: true }).click();
    // Another tab saves, and the next change here is refused.
    await patchMap(page, mapId, { name: `Cycling in the harbour, saved at ${Date.now()}` });
    await page.getByRole("button", { name: "Layer menu", exact: true }).click();
    await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
    await page.getByRole("textbox", { name: "Layer name" }).fill("Counters by lane");
    await page.keyboard.press("Enter");
    const card = page.locator("[data-stale-recovery]");
    await expect(card).toBeVisible({ timeout: 30_000 });
    expect(covering(await atRest(page, [...there, "draw bar", "state card"]))).toEqual([]);
    // With the list of what a reload drops, and its last button in reach.
    await card.getByRole("button", { name: "Reload…", exact: true }).click();
    await expect(card.locator("[data-state-list] li")).toHaveCount(1);
    expect(covering(await atRest(page, [...there, "draw bar", "state card"]))).toEqual([]);
    await card.getByRole("button", { name: "Drop my changes and reload" }).click({ trial: true });
    await page.locator("[data-draw-bar]").getByRole("button", { name: "Done", exact: true }).click();
    await expect(page.locator("[data-draw-bar]")).toHaveCount(0);
    expect(covering(await atRest(page, [...there, "state card"]))).toEqual([]);
    // Beside the Assistant the card keeps a width that one can read.
    await page.locator("[data-assistant-door]").click();
    await expect(page.locator("[data-assistant-pane]")).toBeVisible();
    const beside = await atRest(page, ["legend", "state card"]), wide = beside.find(({ group }) => group === "state card")!;
    expect(covering(beside)).toEqual([]);
    if (width > 1180) expect(wide.right - wide.left).toBeGreaterThanOrEqual(240);
    await context.close();
  });
}

for (const [width, height] of [[1280, 720], [1024, 768], [1440, 900]] as const) {
  test(`in the builder at ${width} × ${height}, the map goes into full screen and back and no part jumps`, async ({ browser, baseURL }) => {
    const { context, page } = await open(browser, baseURL!, { width, height }, true);
    await page.goto(`/maps/${maps["bottom-left"].mapId}`);
    const there = ["buttons", "legend", "widget", "credit", "timeline"];
    await atRest(page, there);
    for (const [press, name] of [["Fullscreen map", "in"], ["Exit fullscreen map", "out"]]) {
      // The edges of each at every frame, from the press to the end, and the width of the status line.
      const ways = await page.evaluate(async (label) => {
        const seen: Record<string, number[]> = { legend: [], timeline: [], "timeline's end": [], "status line's width": [] };
        const look = () => {
          const [legend, timeline, line] = ["[data-map-legend]", "[data-testid=timeline]", "[data-status-bar]"].map((mark) => document.querySelector(mark)!.getBoundingClientRect());
          for (const [part, at] of [["legend", legend.left], ["timeline", timeline.left], ["timeline's end", timeline.right], ["status line's width", line.width]] as const) seen[part].push(at);
        };
        look();
        document.querySelector<HTMLElement>(`button[aria-label="${label}"]`)!.click();
        for (const from = performance.now(); performance.now() - from < 900;) { await new Promise((next) => requestAnimationFrame(next)); look(); }
        return seen;
      }, press);
      for (const [part, way] of Object.entries(ways)) {
        const from = way[0], to = way.at(-1)!;
        expect(Math.min(...way), `${part} ${name}`).toBeGreaterThanOrEqual(Math.min(from, to) - 6);
        expect(Math.max(...way), `${part} ${name}`).toBeLessThanOrEqual(Math.max(from, to) + 6);
      }
      expect(covering(await atRest(page, there))).toEqual([]);
    }
    await context.close();
  });
}

test("in the builder at 1440 × 900, the bar for drawing keeps its distance whatever its line says", async ({ browser, baseURL }) => {
  const { context, page } = await open(browser, baseURL!, { width: 1440, height: 900 }, true);
  await page.goto(`/maps/${maps["bottom-left"].mapId}`);
  const there = ["buttons", "legend", "widget", "credit", "status line", "timeline"];
  await atRest(page, there);
  await page.getByRole("button", { name: "Draw", exact: true }).click();
  const bar = page.locator("[data-draw-bar]"), line = bar.getByRole("status");
  const clear = async (says: string) => {
    const now = await atRest(page, [...there, "draw bar"]), it = now.find(({ group }) => group === "draw bar")!;
    expect(covering(now), says).toEqual([]);
    const widgets = Math.min(...now.filter(({ group, top }) => group === "widget" && top < it.bottom).map(({ left }) => left));
    expect(widgets - it.right, says).toBeGreaterThanOrEqual(7.5);
    expect(await line.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), says).toBe(true);
  };
  for (const tool of ["Select a drawn shape", "Draw points", "Draw a line", "Draw a polygon", "Draw a circle"]) {
    await bar.getByRole("button", { name: tool, exact: true }).click();
    await clear(tool);
  }
  for (const words of [12, 24, 60]) {
    await line.evaluate((el, text) => { el.textContent = text; }, "Another word ".repeat(words).trim());
    await clear(`${2 * words} words`);
  }
  await context.close();
});

for (const embedded of [false, true]) {
  // A frame narrower than 900 has a phone's layout, which has a suite of its own.
  for (const [width, height] of embedded ? [[900, 480]] : [[900, 480], [1280, 480], [1024, 700]]) {
    for (const kind of ["bottom-left", "top-right", "bottom-right"] as const) {
      test(`${embedded ? "embedded" : "published"} at ${width} × ${height}, nothing over the map touches: ${kind}`, async ({ browser, baseURL }) => {
        const { context, page } = await open(browser, baseURL!, { width, height }, false);
        await page.goto(`/v/${maps[kind].token}${embedded ? "?embed=1" : ""}`);
        const now = await atRest(page, ["name", "buttons", "legend", "widget", "credit", "timeline"]);
        expect(covering(now)).toEqual([]);
        expect(offScreen(now, { width, height })).toEqual([]);
        await scrollsInside(page);
        await context.close();
      });
    }
  }
}
