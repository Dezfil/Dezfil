// Draw on the map — the browser proof of the flow criteria: the pencil
// opens the bar, shape tools commit real rows through the overlay, the
// card counts mixed contents honestly, Escape unwinds one level per
// press and closing announces the saved layer, Done keeps what stands of
// a draft, a selected polygon's vertex handles move one vertex durably,
// the pill's delete removes one row, the owner's menu names the cascade
// and the cascade leaves nothing, and the published view carries no draw
// affordance. The bar keeps clear of the map's buttons at every width,
// and its pixel baselines land in both themes.
//
// Environment: the documented verification gate — run with
// DEZFIL_BASE_URL at an isolated instance.
import path from "node:path";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { isAllowedConsoleError } from "./console-allowlist";
import {
  FIXTURES_DIR,
  addLayer,
  consumeExpected,
  createMap,
  patchMap,
  publishMap,
  routeHouse,
  trackConsole,
} from "./support";

const runId = Date.now().toString(36);

/** The current map's sketch summaries, straight from the documented API. */
async function mapSketches(
  page: Page,
  mapId: string,
): Promise<{ table: string; rowCount: number; layerId: string | null }[]> {
  return page.evaluate(async (id) => {
    const r = await fetch(`/api/maps/${id}/sketches`);
    if (!r.ok) throw new Error(await r.text());
    return (await r.json()) as {
      table: string;
      rowCount: number;
      layerId: string | null;
    }[];
  }, mapId);
}

async function sketchRing(
  page: Page,
  table: string,
): Promise<[number, number][]> {
  return page.evaluate(async (name) => {
    const r = await fetch(`/api/sketches/${name}/features`);
    const body = (await r.json()) as {
      features: { kind: string; geometry: { coordinates: [number, number][][] } }[];
    };
    const poly = body.features.find((f) => f.kind === "polygon");
    if (!poly) throw new Error("no polygon feature");
    return poly.geometry.coordinates[0];
  }, table);
}

/** The bar over the map while drawing is on: the tools, Done and the words. */
const drawBar = (page: Page) => page.locator("[data-draw-bar]");

test.describe("draw on the map", () => {
  test("a session mints data, edits a vertex, and cascades away", async ({
    page,
    context,
  }) => {
    const consoleErrors = trackConsole(page);
    await routeHouse(context);
    await page.goto("/");
    const mapId = await createMap(page, `Draw journey ${runId}`);
    await page.goto(`/maps/${mapId}`);
    await basemapSettled(page);

    // The pencil is the last stage control; it opens the bar.
    const pencil = page.getByRole("button", { name: "Draw", exact: true });
    await expect(pencil).toBeVisible({ timeout: 30_000 });
    await pencil.click();
    const dock = page.getByRole("toolbar", { name: "Draw tools" });
    await expect(dock).toBeVisible();
    await expect(
      drawBar(page).getByText("Pick a tool. This session’s shapes become one layer"),
    ).toBeVisible();
    await expect(dock.getByRole("button", { name: "Done", exact: true })).toBeVisible();
    await expect(page.getByText("Esc closes")).toHaveCount(0);

    // A polygon: three vertices, Enter finishes; the card arrives named.
    await dock.getByRole("button", { name: "Draw a polygon" }).click();
    await page.mouse.click(700, 300);
    await page.mouse.click(900, 300);
    await page.mouse.click(800, 450);
    await page.keyboard.press("Enter");
    // The card in the Layers panel; the assistant's context line, hidden
    // while its pane is closed, names the selected layer too.
    const layersPanel = page.getByRole("tabpanel", { name: "Layers" });
    await expect(
      layersPanel.getByText("Sketch", { exact: true }).first(),
    ).toBeVisible({ timeout: 20_000 });
    await expect
      .poll(async () => (await mapSketches(page, mapId))[0]?.rowCount, {
        timeout: 15_000,
      })
      .toBe(1);

    // A point joins the same dataset; the card counts the mix honestly.
    await dock.getByRole("button", { name: "Draw points" }).click();
    await page.mouse.click(760, 340);
    await expect(page.getByText("1 point · 1 polygon")).toBeVisible({
      timeout: 20_000,
    });

    // Escape unwinds one level per press: tool, then dock — and closing
    // announces the saved layer.
    await page.keyboard.press("Escape");
    await expect(dock).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dock).toBeHidden();
    await expect(page.getByText(/Sketch saved · 2 shapes/)).toBeVisible();

    const [sketch] = await mapSketches(page, mapId);
    expect(sketch.rowCount).toBe(2);
    const ringBefore = await sketchRing(page, sketch.table);

    // Selecting the polygon shows its handles; dragging one moves that
    // vertex durably — id, kind and vertex count hold. Without drawing it
    // has a pill of its own, whose Done lets go of it.
    await page.mouse.click(800, 350);
    const words = page.getByText("drag a handle to move a vertex");
    await expect(words).toBeVisible({ timeout: 15_000 });
    await expect(drawBar(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await expect(words).toHaveCount(0);
    await page.mouse.click(800, 350);
    await expect(words).toBeVisible({ timeout: 15_000 });
    const handle = page.getByRole("button", { name: "Move vertex 2" });
    await expect(handle).toBeVisible();
    const box = (await handle.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 60, box.y + 60, { steps: 5 });
    await page.mouse.up();
    await expect
      .poll(
        async () => {
          const ring = await sketchRing(page, sketch.table);
          return (
            ring.length === ringBefore.length &&
            (ring[1][0] !== ringBefore[1][0] ||
              ring[1][1] !== ringBefore[1][1])
          );
        },
        { timeout: 15_000 },
      )
      .toBe(true);

    // The pill's delete removes exactly one row.
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await expect
      .poll(async () => (await mapSketches(page, mapId))[0]?.rowCount, {
        timeout: 15_000,
      })
      .toBe(1);

    // Delete the last feature through the same documented sketch API. The
    // dataset and owning layer stay, now as retained empty spatial data.
    const emptied = await page.evaluate(async (name) => {
      const listed = await fetch(`/api/sketches/${name}/features`);
      const body = (await listed.json()) as { features: { id: string }[] };
      const last = body.features[0];
      if (!last) throw new Error("no final sketch feature");
      const removed = await fetch(
        `/api/sketches/${name}/features/${last.id}`,
        { method: "DELETE" },
      );
      if (!removed.ok) throw new Error(await removed.text());
      const table = await fetch(`/api/tables/${name}`);
      return (await table.json()) as {
        rowCount: number;
        geometryColumn: string | null;
        geometryType: string | null;
      };
    }, sketch.table);
    expect(emptied).toMatchObject({
      rowCount: 0,
      geometryColumn: "geom",
      geometryType: null,
    });
    await expect
      .poll(async () => (await mapSketches(page, mapId))[0]?.rowCount)
      .toBe(0);
    await expect(layersPanel.getByText("Sketch", { exact: true }).first()).toBeVisible();

    // The owner's menu names the cascade; confirming leaves nothing —
    // no layer, no dataset.
    await layersPanel.getByText("Sketch", { exact: true }).first().click();
    await page.getByRole("button", { name: "Layer menu" }).first().click();
    await page
      .getByRole("menuitem", { name: "Delete layer + dataset…" })
      .click();
    await page
      .getByRole("menuitem", { name: /^Delete “Sketch” and draw_journey_/ })
      .click();
    await expect(layersPanel.getByText("Sketch", { exact: true })).toHaveCount(0, {
      timeout: 15_000,
    });
    await expect(page.getByRole("button", { name: "Edit legend title, Sketch" })).toHaveCount(0);
    await expect
      .poll(async () => (await mapSketches(page, mapId)).length, {
        timeout: 15_000,
      })
      .toBe(0);
    await expect
      .poll(
        async () =>
          page.evaluate(async (name) => {
            const r = await fetch(`/api/tables/${name}`);
            return r.status;
          }, sketch.table),
        { timeout: 15_000 },
      )
      .toBe(404);

    expect(
      consoleErrors.filter(
        (e) =>
          !isAllowedConsoleError(e.text, e.url) &&
          // The cascade proof polls the deleted table to its 404 — the
          // browser logs that success condition as a resource error.
          !e.url?.includes(`/api/tables/${sketch.table}`),
      ),
    ).toEqual([]);
  });

  test("Done keeps what stands of a draft, once and in the same dataset, also over a slow save", async ({
    page,
    context,
  }) => {
    const consoleErrors = trackConsole(page);
    // The server takes its time with the shapes: none is stored before the
    // test lets go.
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await routeHouse(context, {
      handler: async (route) => {
        const request = route.request();
        if (request.method() === "POST" && /\/(sketches|features)$/.test(new URL(request.url()).pathname))
          await held;
        return false;
      },
    });
    await page.goto("/");
    const mapId = await createMap(page, `Draw done ${runId}`);
    await patchMap(page, mapId, {
      viewport: { lng: 13.4, lat: 52.52, zoom: 12 },
    });
    await page.goto(`/maps/${mapId}`);
    await basemapSettled(page);
    const pencil = page.getByRole("button", { name: "Draw", exact: true });
    await pencil.click();
    const bar = drawBar(page);
    const done = bar.getByRole("button", { name: "Done", exact: true });

    // A point is on its way when Done is pressed over a line of two points.
    // Both land in one dataset, and the words count both.
    await bar.getByRole("button", { name: "Draw points" }).click();
    await page.mouse.click(760, 340);
    await bar.getByRole("button", { name: "Draw a line" }).click();
    await page.mouse.click(700, 400);
    await page.mouse.click(900, 400);
    await done.click();
    await expect(bar).toHaveCount(0);
    await expect(page.locator("[data-waiting]")).toHaveCount(2);
    release();
    await expect(page.getByText(/Sketch saved · 2 shapes/)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/Sketch saved · 1 shape /)).toHaveCount(0);
    const [sketch, ...others] = await mapSketches(page, mapId);
    expect(others).toEqual([]);
    expect((await sketchFeatures(page, sketch.table)).map((f) => f.kind).sort()).toEqual(["line", "point"]);

    // One point of a line is no shape: it goes, and nothing is stored. By
    // keyboard one Enter is enough, and the pencil has the focus after it.
    await pencil.click();
    await bar.getByRole("button", { name: "Draw a line" }).click();
    await page.mouse.click(700, 460);
    await done.press("Enter");
    await expect(bar).toHaveCount(0);
    await expect(pencil).toBeFocused();
    expect(await mapSketches(page, mapId)).toHaveLength(1);
    expect(await sketchFeatures(page, sketch.table)).toHaveLength(2);

    expect(
      consoleErrors.filter((e) => !isAllowedConsoleError(e.text, e.url)),
    ).toEqual([]);
  });

  test("Undo takes shapes back one by one, while drawing, after it and on another visit, and the view stays", async ({
    page,
    context,
  }) => {
    const consoleErrors = trackConsole(page);
    await routeHouse(context);
    await page.goto("/");
    const mapId = await createMap(page, `Draw undo ${runId}`);
    await patchMap(page, mapId, {
      viewport: { lng: 13.4, lat: 52.52, zoom: 12 },
    });
    await page.goto(`/maps/${mapId}`);
    await basemapSettled(page);
    const zoom = page.locator("[data-status-zoom]");
    const opened = await zoom.textContent();
    await page.getByRole("button", { name: "Draw", exact: true }).click();
    const bar = drawBar(page);
    const count = () =>
      expect.poll(async () => (await mapSketches(page, mapId))[0]?.rowCount, { timeout: 20_000 });
    const undo = page.getByRole("button", { name: /^(Undo|Nothing to undo)/ });
    const redo = page.getByRole("button", { name: /^(Redo|Nothing to redo)/ });

    await bar.getByRole("button", { name: "Draw points" }).click();
    await page.mouse.click(700, 340);
    await expect(page.getByText("1 point", { exact: true })).toBeVisible({ timeout: 20_000 });
    await page.mouse.click(800, 400);
    await page.mouse.click(900, 340);
    await count().toBe(3);
    await expect(undo).toHaveAccessibleName("Undo drawing a shape in Sketch");
    expect(await zoom.textContent()).toBe(opened);

    // Two presses at once are two shapes, and the map and the bar say so.
    await page.keyboard.press("ControlOrMeta+z");
    await page.keyboard.press("ControlOrMeta+z");
    await count().toBe(1);
    await expect(page.getByText("1 point", { exact: true })).toBeVisible({ timeout: 20_000 });
    // With the tool put down the bar counts what the drawing holds.
    await bar.getByRole("button", { name: "Draw points" }).click();
    await expect(bar.getByText("Sketch · 1 shape · pick a tool to keep drawing", { exact: true })).toBeVisible();

    // An unfinished line gives back its points first, and Redo leaves it.
    await bar.getByRole("button", { name: "Draw a line" }).click();
    await page.mouse.click(720, 460);
    await page.mouse.click(880, 460);
    await expect(undo).toHaveAccessibleName("Undo the last point");
    await expect(redo).toBeDisabled();
    await undo.click();
    await undo.click();
    await expect(undo).toHaveAccessibleName("Undo drawing a shape in Sketch");
    await count().toBe(1);

    // After Done and after a new visit the same history goes on.
    await bar.getByRole("button", { name: "Done", exact: true }).click();
    await undo.click();
    await count().toBe(0);
    await expect(undo).toHaveAccessibleName("Nothing to undo");
    await page.reload();
    await expect(redo).toHaveAccessibleName("Redo drawing a shape in Sketch", { timeout: 30_000 });
    // A shape is redone into the drawing that the map shows, so it comes first.
    await expect(page.getByText("0 features", { exact: true })).toBeVisible({ timeout: 20_000 });
    for (const shapes of [1, 2, 3]) {
      await redo.click();
      await count().toBe(shapes);
      await expect(page.getByText(shapes === 1 ? "1 point" : `${shapes} points`, { exact: true })).toBeVisible({ timeout: 20_000 });
    }
    await expect(redo).toHaveAccessibleName("Nothing to redo");

    // On a visit whose history is slow to read, each press still takes one.
    await page.route("**/api/maps/*/history", async (route) => {
      await new Promise((go) => setTimeout(go, 1_500));
      await route.continue();
    });
    await page.reload();
    await expect(undo).toHaveAccessibleName("Undo drawing a shape in Sketch", { timeout: 30_000 });
    await expect(page.getByText("3 points", { exact: true })).toBeVisible({ timeout: 20_000 });
    for (const shapes of [2, 1, 0]) {
      await page.keyboard.press("ControlOrMeta+z");
      await count().toBe(shapes);
    }
    await page.unroute("**/api/maps/*/history");

    expect(
      consoleErrors.filter((e) => !isAllowedConsoleError(e.text, e.url)),
    ).toEqual([]);
  });

  test("what lies over the map is pressed there while a shape tool is on, and nothing is drawn under it", async ({
    page,
    context,
  }) => {
    const consoleErrors = trackConsole(page);
    await routeHouse(context);
    await page.goto("/");
    const mapId = await createMap(page, `Draw under ${runId}`);
    await patchMap(page, mapId, { viewport: { lng: 13.4, lat: 52.52, zoom: 12 } });
    await addLayer(page, mapId, "Places", "SELECT 'Alexanderplatz' AS name, ST_Point(13.4132, 52.5219) AS geom");
    await page.goto(`/maps/${mapId}`);
    await basemapSettled(page);
    await page.getByRole("button", { name: "Draw", exact: true }).click();
    const bar = drawBar(page);
    await bar.getByRole("button", { name: "Draw points" }).click();
    await page.mouse.click(700, 340);
    await expect(page.getByText("1 point", { exact: true })).toBeVisible({ timeout: 20_000 });
    const shapes = async () => (await mapSketches(page, mapId)).map(({ rowCount }) => rowCount);
    const armed = page.locator("svg[data-armed]");

    // The marker of a search, which hangs on the map itself.
    const search = page.getByRole("combobox", { name: "Search this map and places" });
    await search.fill("alex");
    await page.getByRole("option", { name: /Alexanderplatz/ }).click();
    const dismiss = page.getByRole("button", { name: "Dismiss marker" });
    await expect(dismiss).toBeVisible();
    await expect(armed).toHaveCount(1);
    // The flight there and the marker's own fall are over.
    let was = "";
    await expect.poll(async () => { const now = JSON.stringify(await dismiss.boundingBox()), rests = now === was; was = now; return rests; }, { intervals: [300] }).toBe(true);
    const box = (await dismiss.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(dismiss).toHaveCount(0);

    // Every button and link that is seen over the map is on top there. A
    // closed panel keeps its place and is not seen.
    const over = await page.evaluate(() => {
      const map = document.querySelector("svg[data-armed]")!.getBoundingClientRect();
      return [...document.querySelectorAll("button, a[href]")].flatMap((el) => {
        const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
        if (!el.checkVisibility({ visibilityProperty: true }) || x < map.left || x > map.right || y < map.top || y > map.bottom) return [];
        return [{ name: el.getAttribute("aria-label") ?? el.textContent, covered: !!document.elementFromPoint(x, y)?.closest("svg[data-armed]") }];
      });
    });
    expect(over.map(({ name }) => name)).toEqual(expect.arrayContaining(["Zoom in", "Finish drawing", "Edit legend title, Places", "© OpenStreetMap"]));
    expect(over.filter(({ covered }) => covered)).toEqual([]);

    // The card that asks for a reload, which another window brings.
    const elsewhere = await context.newPage();
    await elsewhere.goto("/");
    await patchMap(elsewhere, mapId, { name: `Named elsewhere ${runId}` });
    await elsewhere.close();
    await page.keyboard.press("ControlOrMeta+z");
    const card = page.locator("[data-state-card]").filter({ hasText: "saved a newer version of this map" });
    await expect(card).toBeVisible();
    await consumeExpected(consoleErrors, /\/undo$/, /409/);
    // The map takes no more shapes, so the tool is off with the rest.
    await expect(armed).toHaveCount(0);
    await card.getByRole("button", { name: "Reload", exact: true }).click({ timeout: 10_000 });
    await expect(card).toHaveCount(0);
    await expect(page.getByText(`Named elsewhere ${runId}`).first()).toBeVisible();
    expect(await shapes()).toEqual([1]);

    expect(consoleErrors.filter((e) => !isAllowedConsoleError(e.text, e.url))).toEqual([]);
  });

  test("the bar stands in the middle and clear of the map's buttons at every width", async ({
    page,
    context,
  }) => {
    await routeHouse(context);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    const mapId = await createMap(page, `Draw room ${runId}`);
    await page.goto(`/maps/${mapId}`);
    await basemapSettled(page);
    await page.getByRole("button", { name: "Draw", exact: true }).click();
    const bar = drawBar(page);
    const tool = bar.getByRole("button", { name: "Draw a polygon" });
    await tool.click();
    // How many lines the tools and the words take where the room gets less.
    const lines = () =>
      bar.evaluate((el) => {
        const tops = new Set([...el.querySelectorAll("[role=toolbar] button")].map((b) => Math.round(b.getBoundingClientRect().top + b.getBoundingClientRect().height / 2)));
        return { tools: tops.size, words: Math.round((el.querySelector("[role=status]")!.clientHeight - 8) / 18) };
      });
    const stands = async (where: string) => {
      const at = (await bar.boundingBox())!;
      const stage = (await page.locator("[data-drag-canvas]").boundingBox())!;
      const buttons = (await page.locator('[data-builder-buttons="left"]').boundingBox())!;
      expect(at.x, `${where}: right of the map's buttons`).toBeGreaterThanOrEqual(buttons.x + buttons.width);
      expect(at.x + at.width, `${where}: inside the map`).toBeLessThanOrEqual(stage.x + stage.width);
      expect(await bar.evaluate((el) => el.scrollWidth - el.clientWidth), `${where}: nothing is cut`).toBe(0);
      return { at, stage };
    };
    for (const [width, tools, words] of [[1440, 1, 1], [1180, 1, 1], [1000, 1, 2], [900, 2, 2]] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(500);
      const { at, stage } = await stands(`${width}`);
      expect(Math.abs(at.x + at.width / 2 - (stage.x + stage.width / 2)), `${width}: in the middle`).toBeLessThanOrEqual(1);
      expect(await lines(), `${width}`).toEqual({ tools, words });
    }
    // A tool is still picked, and the map's own buttons take the click.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(500);
    const zoom = async () => Number(await page.locator("[data-status-zoom]").innerText());
    const before = await zoom();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect.poll(zoom).toBeGreaterThan(before);
    await expect(tool).toHaveAttribute("aria-pressed", "true");
    // Fullscreen: over the same spot of the map, and under the header.
    const docked = (await stands("docked")).at;
    await page.getByRole("button", { name: "Fullscreen map" }).click();
    await page.waitForTimeout(700);
    const full = (await stands("fullscreen")).at;
    expect(Math.abs(full.x - docked.x)).toBeLessThanOrEqual(1);
    const header = (await page.locator('header [class*="headCard"]').boundingBox())!;
    expect(full.y).toBeGreaterThanOrEqual(header.y + header.height);
  });

  test("the pencil waits for the map, so a shape drawn the moment the builder opens is kept", async ({
    page,
    context,
  }) => {
    const consoleErrors = trackConsole(page);
    // The map canvas arrives in a script of its own after the builder's
    // frame, so the stage controls show before there is a map to place a
    // shape on: a polygon drawn in that window was dropped, with no
    // request and no word. The script is held here, as a slow connection
    // or a busy machine holds it.
    let release!: () => void;
    const canvasScript = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held = 0;
    await routeHouse(context, {
      handler: async (route) => {
        const url = new URL(route.request().url());
        if (!url.pathname.startsWith("/_next/static/") || !url.pathname.endsWith(".js"))
          return false;
        const response = await route.fetch();
        const body = await response.text();
        // The canvas's own failure marker names its script, whatever
        // the build calls the file.
        if (body.includes("data-map-webgl-failed")) {
          held += 1;
          await canvasScript;
        }
        await route.fulfill({ response, body });
        return true;
      },
    });
    await page.goto("/");
    const mapId = await createMap(page, `Draw early ${runId}`);
    // The held script delays the load event, so the page is taken as
    // soon as its document is in.
    await page.goto(`/maps/${mapId}`, { waitUntil: "domcontentloaded" });
    const pencil = page.getByRole("button", { name: "Draw", exact: true });
    await expect(pencil).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => held, { timeout: 15_000 }).toBeGreaterThan(0);
    await expect(page.locator("canvas")).toHaveCount(0);
    await expect(pencil, "no map yet, so no drawing session").toBeDisabled();

    release();
    await expect(pencil).toBeEnabled({ timeout: 30_000 });
    await pencil.click();
    const dock = page.getByRole("toolbar", { name: "Draw tools" });
    await dock.getByRole("button", { name: "Draw a polygon" }).click();
    await page.mouse.click(700, 300);
    await page.mouse.click(900, 300);
    await page.mouse.click(800, 450);
    await page.keyboard.press("Enter");
    await expect
      .poll(async () => (await mapSketches(page, mapId))[0]?.rowCount ?? 0, {
        timeout: 15_000,
      })
      .toBe(1);

    expect(
      consoleErrors.filter((e) => !isAllowedConsoleError(e.text, e.url)),
    ).toEqual([]);
  });

  test("the published view carries no draw affordance", async ({
    page,
    context,
  }) => {
    const consoleErrors = trackConsole(page);
    await routeHouse(context);
    await page.goto("/");
    const mapId = await createMap(page, `Draw publish ${runId}`);
    // A sketch through the documented API — the published side renders
    // the layer like any other, and offers no drawing.
    await page.evaluate(async function readThenWriteSetup(id) {
      const read = await fetch(`/api/maps/${id}`, { cache: "no-store" });
      if (!read.ok) throw new Error(await read.text());
      const shown = await read.json();
      const r = await fetch(`/api/maps/${id}/sketches`, {
        method: "POST",
        headers: { "content-type": "application/json", "X-Edit-Revision": shown.editRevision },
        body: JSON.stringify({
          feature: {
            kind: "polygon",
            geometry: {
              type: "Polygon",
              coordinates: [
                [
                  [13.0, 52.0],
                  [13.2, 52.0],
                  [13.1, 52.2],
                  [13.0, 52.0],
                ],
              ],
            },
          },
        }),
      });
      if (!r.ok) throw new Error(await r.text());
    }, mapId);
    const token = await publishMap(page, mapId);
    await page.goto(`/v/${token}`);
    await expect(page.locator('[class*="stageStack"]').first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(
      page.getByRole("button", { name: "Draw", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("toolbar", { name: "Draw tools" }),
    ).toHaveCount(0);
    expect(
      consoleErrors.filter((e) => !isAllowedConsoleError(e.text, e.url)),
    ).toEqual([]);
  });
});

for (const theme of ["light", "dark"] as const) {
  test(`the draw bar matches its ${theme} baseline`, async ({
    page,
    context,
  }) => {
    await page.addInitScript((t) => {
      window.localStorage.setItem("dezfil-theme", t);
    }, theme);
    await routeHouse(context);
    await page.goto("/");
    const mapId = await createMap(page, `Draw pixels ${theme} ${runId}`);
    await page.goto(`/maps/${mapId}`);
    const pencil = page.getByRole("button", { name: "Draw", exact: true });
    await expect(pencil).toBeVisible({ timeout: 30_000 });
    await pencil.click();
    const dock = page.getByRole("toolbar", { name: "Draw tools" });
    await dock.getByRole("button", { name: "Draw a polygon" }).click();
    await expect(
      page.getByText("Click to place vertices", { exact: false }),
    ).toBeVisible();
    await expect(drawBar(page)).toHaveScreenshot(`draw-bar-${theme}.png`, {
      animations: "disabled",
      stylePath: path.join(FIXTURES_DIR, "stage-stack-screenshot.css"),
    });
  });
}

// — a selected drawn shape looks selected, whatever its kind. One case
// per kind: it draws the kind under test and a companion, arms the
// select tool, and measures the selection on the rendered overlay — not
// on the words, which already named every kind on main — then deletes by
// the control and, after redrawing, by the key, asserting that the
// selected identifier and no other is what went. Against main the point,
// line, rectangle and circle cases go red at the mark; polygon and
// freehand already drew theirs and stay green throughout.

type SketchKind =
  | "point"
  | "line"
  | "polygon"
  | "rectangle"
  | "circle"
  | "freehand";

const KIND_NAME: Record<SketchKind, string> = {
  point: "Point",
  line: "Line",
  polygon: "Polygon",
  rectangle: "Rectangle",
  circle: "Circle",
  freehand: "Freehand shape",
};

/** The kinds whose selection carries vertex handles. */
const HANDLE_KINDS: SketchKind[] = ["polygon", "freehand"];

/** The overlay's selection mark: the accent outline every selected kind
 * draws over its glow. Matched by class, so the locator finds the
 * polygon and freehand marks too. */
const SELECTION_MARK = 'svg[class*="overlay"] [class*="selectLine"]';

/** A mark's edges may sit this far from the drawn extent: the 3 px
 * stroke, projection rounding, the freehand sampler's 3 px step. */
const MARK_TOLERANCE_PX = 8;

/** A selected point's ring radius, in screen pixels (selection-mark.ts). */
const POINT_MARK_PX = 12;

interface Extent {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Placement {
  draw: (page: Page, dock: Locator) => Promise<void>;
  /** Where a click selects it. */
  at: [number, number];
  /** The screen extent its mark must cover afterwards. */
  extent: Extent;
}

/** Each kind's gesture around a centre, and the extent it leaves. */
function placement(kind: SketchKind, cx: number, cy: number): Placement {
  const arm = (dock: Locator, name: string) =>
    dock.getByRole("button", { name }).click();
  const drag = async (page: Page, points: [number, number][]) => {
    await page.mouse.move(points[0][0], points[0][1]);
    await page.mouse.down();
    for (const [x, y] of points.slice(1))
      await page.mouse.move(x, y, { steps: 12 });
    await page.mouse.up();
  };
  switch (kind) {
    case "point":
      return {
        draw: async (page, dock) => {
          await arm(dock, "Draw points");
          await page.mouse.click(cx, cy);
        },
        at: [cx, cy],
        extent: {
          x: cx - POINT_MARK_PX,
          y: cy - POINT_MARK_PX,
          w: 2 * POINT_MARK_PX,
          h: 2 * POINT_MARK_PX,
        },
      };
    case "line":
      return {
        draw: async (page, dock) => {
          await arm(dock, "Draw a line");
          await page.mouse.click(cx - 100, cy);
          await page.mouse.click(cx + 100, cy);
          await page.keyboard.press("Enter");
        },
        at: [cx, cy],
        extent: { x: cx - 100, y: cy, w: 200, h: 0 },
      };
    case "polygon":
      return {
        draw: async (page, dock) => {
          await arm(dock, "Draw a polygon");
          await page.mouse.click(cx - 100, cy - 60);
          await page.mouse.click(cx + 100, cy - 60);
          await page.mouse.click(cx, cy + 80);
          await page.keyboard.press("Enter");
        },
        at: [cx, cy],
        extent: { x: cx - 100, y: cy - 60, w: 200, h: 140 },
      };
    case "rectangle":
      return {
        draw: async (page, dock) => {
          await arm(dock, "Draw a rectangle");
          await drag(page, [
            [cx - 80, cy - 60],
            [cx + 80, cy + 60],
          ]);
        },
        at: [cx, cy],
        extent: { x: cx - 80, y: cy - 60, w: 160, h: 120 },
      };
    case "circle":
      return {
        draw: async (page, dock) => {
          await arm(dock, "Draw a circle");
          await drag(page, [
            [cx, cy],
            [cx + 60, cy],
          ]);
        },
        at: [cx, cy],
        extent: { x: cx - 60, y: cy - 60, w: 120, h: 120 },
      };
    case "freehand":
      return {
        draw: async (page, dock) => {
          await arm(dock, "Draw freehand");
          await drag(page, [
            [cx - 80, cy - 60],
            [cx + 80, cy - 60],
            [cx + 80, cy + 60],
            [cx - 80, cy + 60],
            [cx - 80, cy - 60],
          ]);
        },
        at: [cx, cy],
        extent: { x: cx - 80, y: cy - 60, w: 160, h: 120 },
      };
  }
}

interface SketchFeature {
  id: string;
  kind: string;
  geometry: { type: string; coordinates: unknown };
}

/** The sketch's rows, straight from the documented API. */
async function sketchFeatures(
  page: Page,
  table: string,
): Promise<SketchFeature[]> {
  return page.evaluate(async (name) => {
    const r = await fetch(`/api/sketches/${name}/features`);
    if (!r.ok) throw new Error(await r.text());
    return ((await r.json()) as { features: SketchFeature[] }).features;
  }, table);
}

const featureIds = async (page: Page, table: string) =>
  (await sketchFeatures(page, table)).map((f) => f.id).sort();

/** Click a drawn shape with the select tool armed and wait for the words
 * to name it — the precondition, which main already meets, not the
 * evidence. The click repeats slowly (never inside a double-click) in
 * case the layer's refresh had not painted the shape yet. */
async function selectAt(page: Page, [x, y]: [number, number], name: string) {
  await expect
    .poll(
      async () => {
        await page.mouse.click(x, y);
        const pills = await page.getByRole("status").allTextContents();
        return pills.some((t) => t.includes(name) && t.includes("Delete"));
      },
      { timeout: 20_000, intervals: [1_000] },
    )
    .toBe(true);
}

/** Third-party hosts are blocked, so the builder falls back to its offline
 * basemap. That style swap rebuilds the map, and a shape drawn across it
 * can be lost; the fallback's notice says it has happened. */
const basemapSettled = (page: Page) =>
  expect(page.getByText("The basemap did not load · showing the data only")).toBeVisible({ timeout: 30_000 });

/** The mark's rendered box against the drawn extent, edge by edge. */
async function expectMarkOver(page: Page, extent: Extent, label: string) {
  const mark = page.locator(SELECTION_MARK);
  await expect(mark, `${label}: one selection mark on the map`).toHaveCount(1);
  const box = await mark.boundingBox();
  expect(box, `${label}: the mark has a rendered box`).not.toBeNull();
  const edges = {
    left: Math.abs(box!.x - extent.x),
    top: Math.abs(box!.y - extent.y),
    right: Math.abs(box!.x + box!.width - (extent.x + extent.w)),
    bottom: Math.abs(box!.y + box!.height - (extent.y + extent.h)),
  };
  for (const [edge, off] of Object.entries(edges))
    expect(
      off,
      `${label}: the mark's ${edge} edge is ${off.toFixed(1)} px from the drawn extent`,
    ).toBeLessThanOrEqual(MARK_TOLERANCE_PX);
}

for (const kind of Object.keys(KIND_NAME) as SketchKind[]) {
  // The companion already draws its mark on main, so the "moves rather
  // than doubles" step cannot manufacture a red for the polygon case.
  const companion: SketchKind = kind === "polygon" ? "freehand" : "polygon";
  const under = placement(kind, 800, 320);
  const other = placement(companion, 1000, 500);

  test(`a selected ${kind} looks selected on the map, and its delete removes it`, async ({
    page,
    context,
  }) => {
    const consoleErrors = trackConsole(page);
    await routeHouse(context);
    await page.goto("/");
    const mapId = await createMap(page, `Draw select ${kind} ${runId}`);
    // A city zoom, so a screen-drawn circle projects as one and the
    // drawn extents below hold within their tolerance.
    await patchMap(page, mapId, {
      viewport: { lng: 13.4, lat: 52.52, zoom: 12 },
    });
    await page.goto(`/maps/${mapId}`);
    await basemapSettled(page);
    const pencil = page.getByRole("button", { name: "Draw", exact: true });
    await expect(pencil).toBeVisible({ timeout: 30_000 });
    await pencil.click();
    const dock = page.getByRole("toolbar", { name: "Draw tools" });
    await expect(dock).toBeVisible();
    const rows = () =>
      expect.poll(
        async () => (await mapSketches(page, mapId))[0]?.rowCount ?? 0,
        { timeout: 20_000 },
      );

    // The first shape leaves the view where it is, so the screen positions
    // of the measured shapes hold from the start.
    await under.draw(page, dock);
    await rows().toBe(1);
    const [sketch] = await mapSketches(page, mapId);
    await other.draw(page, dock);
    await rows().toBe(2);
    await dock.getByRole("button", { name: "Select a drawn shape" }).click();

    // One row per kind, so the kind names the identifier.
    const before = await sketchFeatures(page, sketch.table);
    const idOf = (k: SketchKind) => {
      const rows = before.filter((f) => f.kind === k);
      expect(rows, `one ${k} row`).toHaveLength(1);
      return rows[0].id;
    };
    const underId = idOf(kind);
    const otherId = idOf(companion);

    // the mark on the map, over the shape's own extent.
    await selectAt(page, under.at, KIND_NAME[kind]);
    await expectMarkOver(page, under.extent, kind);
    // handles for polygon and freehand only, one per vertex.
    const ring = before.find((f) => f.id === underId)!.geometry.coordinates;
    const expectedHandles = HANDLE_KINDS.includes(kind)
      ? (ring as [number, number][][])[0].length - 1
      : 0;
    await expect(
      page.getByRole("button", { name: /^Move vertex \d+$/ }),
    ).toHaveCount(expectedHandles);

    // selecting another moves the mark; picking a tool, here letting go
    // of the select tool, clears it.
    await selectAt(page, other.at, KIND_NAME[companion]);
    await expectMarkOver(page, other.extent, `${companion} (companion)`);
    await dock.getByRole("button", { name: "Select a drawn shape" }).click();
    await expect(page.locator(SELECTION_MARK)).toHaveCount(0);

    // Criterion 3 by the control: the selected identifier goes, the
    // other stays; the mark goes with it.
    await selectAt(page, under.at, KIND_NAME[kind]);
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await expect
      .poll(() => featureIds(page, sketch.table), { timeout: 20_000 })
      .toEqual([otherId]);
    await expect(page.locator(SELECTION_MARK)).toHaveCount(0);

    // Criterion 3 by the key, on a fresh row of the same kind.
    await under.draw(page, dock);
    await rows().toBe(2);
    await dock.getByRole("button", { name: "Select a drawn shape" }).click();
    const redrawn = (await sketchFeatures(page, sketch.table)).filter(
      (f) => f.kind === kind,
    );
    expect(redrawn).toHaveLength(1);
    expect(redrawn[0].id).not.toBe(underId);
    await selectAt(page, under.at, KIND_NAME[kind]);
    await page.keyboard.press("Delete");
    await expect
      .poll(() => featureIds(page, sketch.table), { timeout: 20_000 })
      .toEqual([otherId]);

    expect(
      consoleErrors.filter((e) => !isAllowedConsoleError(e.text, e.url)),
    ).toEqual([]);
  });
}
