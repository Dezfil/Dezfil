import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test, expect, type Page } from "@playwright/test";
import { startFront, type Front, type Instead } from "./busy-front";
import { addLayer, createMap, publishMap, routeHouse, listAnswered } from "./support";

// The tile test needs DEZFIL_RENDER_CAP_FEATURES=2000 and
// DEZFIL_EGRESS_ALLOWLIST=127.0.0.1 on the server, like the layer matrix.

/**
 * What a person sees while the server is busy, starting or gone. The app
 * stands behind a stand-in for a proxy, which gives such answers in its
 * place: they never come from the app itself.
 */

const runId = Date.now().toString(36);
const BUSY: Instead = { status: 503, retryAfter: 2 };
const KINDS: [string, Instead][] = [
  ["503", BUSY],
  ["429", { status: 429, retryAfter: 2, body: "Too many requests." }],
  ["a server that is gone", "gone"],
];
let front: Front;

test.beforeEach(async ({ context, baseURL }) => {
  front = await startFront(baseURL!);
  // The browser names the address it is at by itself.
  await context.setExtraHTTPHeaders({});
  await routeHouse(context, { basemapStyleStub: true });
});
test.afterEach(async () => { await front.close(); });

/** A new map with one layer, open in the builder. */
async function openMap(page: Page, name: string, sql = "SELECT ST_Point(13, 52) AS geometry") {
  await page.goto(`${front.url}/maps`);
  await expect(page.getByRole("heading", { name: "Maps", exact: true })).toBeVisible();
  const map = await createMap(page, `${name} ${runId}`);
  const layer = await addLayer(page, map, "Berths", sql);
  await page.goto(`${front.url}/maps/${map}`);
  await expect(layerMenu(page)).toBeVisible();
  return { map, layer };
}
const layerMenu = (page: Page) => page.locator("li", { hasText: "Berths" }).getByRole("button", { name: "Layer menu", exact: true });
/** Whether the page was loaded anew since this was called. */
async function markDocument(page: Page) {
  await page.evaluate(() => { (window as unknown as { sameDocument: boolean }).sameDocument = true; });
  return () => page.evaluate(() => (window as unknown as { sameDocument?: boolean }).sameDocument === true);
}
const lookAt = (page: Page) => page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
const isSession = (asked: { path: string }) => asked.path === "/api/auth/session";
/** How often the page asked. Where a connection is cut, the browser repeats
 * the request by itself, at once and on every connection it holds. */
const tries = (asked: { at: number }[]) => asked.filter(({ at }, i) => i === 0 || at - asked[i - 1].at > 300).length;

for (const [what, instead] of [...KINDS, ["a server that is slow to wake", "held"] as [string, Instead]]) {
  test(`a tab left open meets ${what}: it waits and comes back with everything in it`, async ({ page }) => {
    await openMap(page, "Left open");
    await layerMenu(page).click();
    await page.getByRole("menuitem", { name: "Edit source" }).click();
    const editor = page.getByRole("textbox", { name: "Layer SQL query" });
    const typed = "SELECT ST_Point(14, 53) AS geometry";
    await editor.fill(typed);
    await expect(editor).toBeFocused();
    const same = await markDocument(page);

    const from = front.seen.length;
    front.answer(() => instead);
    await lookAt(page);
    const line = page.getByText("Waiting for the server…", { exact: true });
    await expect(line).toBeVisible();
    // The line stands alone: nothing private shows before the server has named the account.
    await expect(editor).toBeHidden();
    await expect(page.getByRole("link", { name: "Dezfil" })).toBeHidden();
    await page.waitForTimeout(5_000);
    await expect(line).toBeVisible();
    // Three times in five seconds at the most, each later than the last.
    expect(tries(front.seen.slice(from).filter(isSession))).toBeLessThanOrEqual(3);

    front.answer(null);
    await expect(editor).toBeVisible({ timeout: 20_000 });
    await expect(line).toHaveCount(0);
    await expect(editor).toHaveText(typed);
    await expect(editor).toBeFocused();
    expect(await same()).toBe(true);
  });
}

test("a tab opened while the session check is refused loads once and waits", async ({ page }) => {
  const loads = () => front.seen.filter((asked) => asked.path === "/maps").length;
  front.answer((asked) => (isSession(asked) ? BUSY : null));
  await page.goto(`${front.url}/maps`);
  await expect(page.getByText("Waiting for the server…", { exact: true })).toBeVisible();
  await page.waitForTimeout(5_000);
  expect(loads()).toBe(1);
  expect(front.seen.filter(isSession).length).toBeLessThanOrEqual(3);
  front.answer(null);
  await expect(page.getByRole("heading", { name: "Maps", exact: true })).toBeVisible({ timeout: 20_000 });
  expect(loads()).toBe(1);
});

// ---- saves the page makes by itself

/** Asks the API as the page does. */
const api = (page: Page, method: string, path: string, body?: unknown) => page.evaluate(async ([m, p, b]) => {
  const response = await fetch(p!, { method: m!, cache: "no-store", ...(b === null ? {} : { headers: { "content-type": "application/json" }, body: b }) });
  if (!response.ok) throw new Error(`${m} ${p}: ${response.status} ${await response.text()}`);
  return await response.json() as unknown;
}, [method, path, body === undefined ? null : JSON.stringify(body)] as const);

type MapRead = { basemap: string | null; editRevision: string; layers: { style: { opacity: number } }[] };
const readMap = async (page: Page, map: string) => (await api(page, "GET", `/api/maps/${map}`)) as MapRead;
const waitingLine = (page: Page) => page.locator('[data-save-status="waiting"]');
/** An edit of the document itself; the camera and the card's picture are kept beside it. */
const isEdit = (asked: { method: string; path: string; body: string }) => /^(PATCH|PUT)$/.test(asked.method)
  && /^\/api\/(maps|layers|recipes)\//.test(asked.path) && !asked.path.endsWith("/thumbnail") && !asked.body.startsWith('{"viewport"');
const editsSince = (from: number) => front.seen.slice(from).filter(isEdit);

for (const [what, instead] of KINDS) {
  test(`edits of a map meet ${what}: they stay, say so, and are stored once the server is back`, async ({ page }) => {
    const { map, layer } = await openMap(page, "Edits");
    await page.getByRole("button", { name: /^Berths/ }).first().click();
    const opacity = page.getByRole("slider", { name: "Layer opacity" });
    await expect(opacity).toHaveValue("1");

    const from = front.seen.length;
    front.answer((asked) => (/^\/api\/(maps|layers)\//.test(asked.path) ? instead : null));
    await opacity.fill("0.6"); await opacity.blur();
    await expect(waitingLine(page)).toHaveText("Not saved yet. Trying again…");
    await page.getByRole("tab", { name: "Basemap" }).click();
    await page.getByRole("button", { name: "Dark", exact: true }).click();
    await page.waitForTimeout(4_000);

    // Nothing is taken back, nothing is called a failure, and the server is
    // left alone: one save at a time, each try later than the last.
    await expect(page.getByRole("button", { name: "Dark", exact: true })).toHaveAttribute("data-active", "true");
    await expect(waitingLine(page)).toHaveText("Not saved yet. Trying again…");
    await expect(page.getByText("Saving…", { exact: true })).toBeHidden();
    await expect(page.locator("[data-map-error]")).toHaveCount(0);
    expect(editsSince(from).every((asked) => asked.path === `/api/layers/${layer}`)).toBe(true);
    expect(tries(editsSince(from))).toBeLessThanOrEqual(4);

    front.answer(null);
    await expect(waitingLine(page)).toHaveText("Saved", { timeout: 30_000 });
    await expect.poll(async () => { const now = await readMap(page, map); return [now.layers[0].style.opacity, now.basemap]; }).toEqual([0.6, "dark"]);
    await expect(waitingLine(page)).toHaveText("", { timeout: 10_000 });
    // Each edit was stored once.
    expect(editsSince(from).filter((asked) => asked.status === 200)).toHaveLength(2);
    await page.getByRole("tab", { name: "Layers" }).click();
    await expect(opacity).toHaveValue("0.6");
  });
}

test("a save whose answer is lost is found by a read and not sent twice", async ({ page }) => {
  const { map } = await openMap(page, "Lost answer");
  await page.getByRole("tab", { name: "Basemap" }).click();
  const from = front.seen.length;
  let lost = false;
  front.answer((asked) => {
    if (lost || !isEdit(asked) || !asked.body.includes("basemap")) return null;
    lost = true;
    return "lost";
  });
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await expect.poll(async () => (await readMap(page, map)).basemap).toBe("dark");
  await expect(page.getByText("Saving…", { exact: true })).toBeHidden();
  // The next edit builds on the stored one.
  await page.getByRole("button", { name: "Light", exact: true }).click();
  await expect.poll(async () => (await readMap(page, map)).basemap).toBe("light");
  await expect(page.locator("[data-map-error]")).toHaveCount(0);
  // A browser repeats a request by itself where the connection broke under
  // it; the server refuses that one as stale, and nothing is stored twice.
  const sent = editsSince(from).map((asked) => [asked.body, asked.status]);
  expect(sent.filter(([, status]) => status === 200)).toEqual([['{"basemap":"dark"}', 200], ['{"basemap":"light"}', 200]]);
  expect(sent.length).toBeLessThanOrEqual(3);
});

test("a save that waited never overwrites what somebody else stored meanwhile", async ({ page }) => {
  const { map } = await openMap(page, "Meanwhile");
  await page.getByRole("tab", { name: "Basemap" }).click();
  front.answer((asked) => (isEdit(asked) && asked.body.includes("basemap") ? BUSY : null));
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await expect(waitingLine(page)).toHaveText("Not saved yet. Trying again…");
  // Another page of the same map stores a change of its own.
  await page.evaluate(async (id) => {
    const { editRevision } = await (await fetch(`/api/maps/${id}`, { cache: "no-store" })).json();
    const stored = await fetch(`/api/maps/${id}`, { method: "PATCH", headers: { "content-type": "application/json", "X-Edit-Revision": editRevision }, body: JSON.stringify({ name: "Theirs" }) });
    if (!stored.ok) throw new Error(await stored.text());
  }, map);
  front.answer(null);
  const notice = page.locator("[data-stale-recovery]");
  await expect(notice).toContainText("You saved a newer version of this map somewhere else", { timeout: 30_000 });
  await expect(notice).toContainText("Your changes to the basemap are not saved. They are still here, marked unsaved.");
  await expect(waitingLine(page)).toHaveText("");
  // The edit is still on the page, and theirs is what is stored.
  await expect(page.getByRole("button", { name: "Dark", exact: true })).toHaveAttribute("data-active", "true");
  expect(await readMap(page, map)).toMatchObject({ name: "Theirs", basemap: null });
});

test("leaving the page asks first while an edit waits, and never once it is stored", async ({ page }) => {
  await openMap(page, "Leaving");
  await page.getByRole("tab", { name: "Basemap" }).click();
  const asked: string[] = [];
  page.on("dialog", (dialog) => { asked.push(dialog.type()); void dialog.dismiss(); });
  front.answer((request) => (isEdit(request) ? BUSY : null));
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await expect(waitingLine(page)).toHaveText("Not saved yet. Trying again…");
  const url = page.url();
  await page.getByRole("link", { name: "Dezfil" }).first().click();
  await expect.poll(() => asked).toEqual(["beforeunload"]);
  expect(page.url()).toBe(url);
  front.answer(null);
  await expect(waitingLine(page)).toHaveText("Saved", { timeout: 30_000 });
  await page.getByRole("link", { name: "Dezfil" }).first().click();
  await expect.poll(() => page.url()).not.toBe(url);
  expect(asked).toHaveLength(1);
});

for (const [what, instead] of KINDS) {
  test(`edits of a workflow meet ${what}: they stay, say so, and are stored once the server is back`, async ({ page }) => {
    await page.goto(`${front.url}/workflows`);
    await expect(page.getByRole("heading", { name: "Workflows", exact: true })).toBeVisible();
    const { recipe } = (await api(page, "POST", "/api/recipes", { name: `Waiting ${runId}` })) as { recipe: { id: string } };
    const step = await page.evaluate(async ({ id, name }) => {
      const read = (await (await fetch(`/api/recipes/${id}`)).json()) as { recipe: { editRevision: string } };
      const added = await fetch(`/api/recipes/${id}/steps`, { method: "POST", headers: { "content-type": "application/json", "X-Edit-Revision": read.recipe.editRevision },
        body: JSON.stringify({ operation: "sql_step", parameters: { name, sql: "SELECT 1 AS one" } }) });
      return ((await added.json()) as { step: { id: string } }).step;
    }, { id: recipe.id, name: `waiting_${runId}` });
    await page.goto(`${front.url}/workflows/${recipe.id}`);
    await page.locator(`.react-flow__node[data-id="${step.id}"] [data-node]`).click();
    const sql = page.locator('[data-node-panel] [data-param="sql"]');
    await expect(sql).toBeVisible();

    const from = front.seen.length;
    front.answer((asked) => (asked.path.startsWith("/api/recipes/") && !asked.path.endsWith("/runs") ? instead : null));
    await sql.fill("SELECT 2 AS two");
    await expect(waitingLine(page)).toHaveText("Not saved yet. Trying again…");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Arrange by dependency" }).click();
    await page.waitForTimeout(3_000);
    await expect(waitingLine(page)).toHaveText("Not saved yet. Trying again…");
    await expect(page.locator('[data-save-status="whisper"]')).toHaveText("");

    front.answer(null);
    await expect(waitingLine(page)).toHaveText("Saved", { timeout: 30_000 });
    const stored = async () => ((await api(page, "GET", `/api/recipes/${recipe.id}`)) as { recipe: { steps: { parameters: { sql: string } }[] } }).recipe.steps[0].parameters.sql;
    await expect.poll(stored).toBe("SELECT 2 AS two");
    await expect.poll(async () => Object.keys(((await api(page, "GET", `/api/recipes/${recipe.id}/layout`)) as { layout: { steps: object } }).layout.steps)).toEqual([step.id]);
    await expect(page.locator("[data-stale-recovery]")).toHaveCount(0);
    expect(editsSince(from).filter((asked) => asked.status === 200).map((asked) => asked.method)).toEqual(["PATCH", "PUT"]);
  });
}

// ---- what the map draws

test("tiles the server had no time for come by themselves, in the builder and on the published page", async ({ page, baseURL }) => {
  test.setTimeout(300_000);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const imagery = createServer((_, answer) => { answer.writeHead(200, { "content-type": "image/png" }); answer.end(png); });
  await new Promise<void>((resolve) => { imagery.listen(0, "127.0.0.1", resolve); });
  const setImagery = (url: string | null) => page.request.patch(`${baseURL}/api/instance/settings`, {
    headers: { origin: new URL(baseURL!).origin }, data: { satelliteUrl: url, satelliteAttribution: url && "Imagery fixture" },
  });
  try {
    await page.goto(`${front.url}/maps`);
    await expect(page.getByRole("heading", { name: "Maps", exact: true })).toBeVisible();
    expect((await setImagery(`http://127.0.0.1:${(imagery.address() as AddressInfo).port}/{z}/{x}/{y}.png`)).status()).toBe(200);
    const map = await createMap(page, `Tiles ${runId}`);
    await addLayer(page, map, "Berths", "SELECT ST_Point(-10 + (i % 160) * 0.25, 38 + (i // 160) * 0.12) AS geometry, i FROM range(0, 24001) AS r(i)");
    await page.evaluate(async (id) => {
      const read = async () => ((await (await fetch(`/api/maps/${id}`, { cache: "no-store" })).json()) as { editRevision: string }).editRevision;
      for (const body of [{ basemap: "satellite" }, { viewport: { lng: 10, lat: 47, zoom: 5.4, bearing: 0, pitch: 0 } }]) {
        const stored = await fetch(`/api/maps/${id}`, { method: "PATCH", headers: { "content-type": "application/json", "X-Edit-Revision": await read() }, body: JSON.stringify(body) });
        if (!stored.ok) throw new Error(await stored.text());
      }
    }, map);
    await page.goto(`${front.url}/maps/${map}`);
    await expect(page.getByRole("button", { name: /^Berths/ }).first().locator('[data-drawn="tiled"]')).toContainText("features", { timeout: 120_000 });
    const token = await publishMap(page, map);

    // Both open at the stored view, whose imagery goes no deeper than zoom 6.
    const zoom = 6;
    for (const [where, address] of [["builder", `/maps/${map}`], ["published page", `/v/${token}`]] as const) {
      await test.step(where, async () => {
        const isTile = (asked: { path: string }) => asked.path.includes("/tiles/");
        const kind = (path: string) => (path.includes("/satellite/") ? "imagery" : "layer");
        const from = front.seen.length;
        front.answer((asked) => (isTile(asked) ? BUSY : null));
        await page.goto(`${front.url}${address}`);
        await expect.poll(() => new Set(front.seen.slice(from).filter(isTile).map((asked) => kind(asked.path))).size, { timeout: 30_000 }).toBe(2);
        await page.waitForTimeout(6_000);
        const busy = front.seen.slice(from).filter(isTile);
        const inView = (path: string) => kind(path) === "layer" || Number(/\/tiles\/(\d+)\//.exec(path)?.[1]) <= zoom;
        const missing = new Set(busy.map((asked) => asked.path));
        // Nobody asks for all of them over and over: a few ask for the rest.
        expect(busy.length).toBeLessThanOrEqual(missing.size + 6 * 3 + 4 * 3);

        front.answer(null);
        await expect.poll(() => {
          const there = new Set(front.seen.slice(from).filter((asked) => asked.status === 200 || asked.status === 204).map((asked) => asked.path));
          return [...missing].filter((path) => inView(path) && !there.has(path));
        }, { timeout: 60_000 }).toEqual([]);
        // And then it is quiet again.
        const after = front.seen.length;
        await page.waitForTimeout(3_000);
        expect(front.seen.slice(after).filter(isTile)).toEqual([]);
        await test.info().attach(where, { body: await page.screenshot(), contentType: "image/png" });
      });
    }
  } finally {
    await setImagery(null);
    imagery.close();
  }
});

test("a map opened while the server is busy is drawn after a wait, with its layers", async ({ page }) => {
  const { map } = await openMap(page, "Opened");
  const same = async () => front.seen.filter((asked) => asked.path === `/maps/${map}`).length;
  const loads = await same();
  front.answer((asked) => (/^\/api\/(maps|layers)\//.test(asked.path) ? BUSY : null));
  await page.goto(`${front.url}/maps/${map}`);
  await page.waitForTimeout(4_000);
  await expect(page.locator("[data-map-error]")).toHaveCount(0);
  await expect(page.getByText(/Request failed|Come back later/)).toHaveCount(0);
  front.answer(null);
  await expect(layerMenu(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: /^Berths/ }).first()).toContainText("1 feature", { timeout: 30_000 });
  expect(await same()).toBe(loads + 1);
});

// ---- what the person starts

test("shapes drawn while the server is busy stay on the map and are stored in their order", async ({ page }) => {
  const { map } = await openMap(page, "Drawn");
  await page.getByRole("button", { name: "Draw", exact: true }).click();
  await page.getByRole("toolbar", { name: "Draw tools" }).getByRole("button", { name: "Draw points" }).click();
  const isShape = (asked: { method: string; path: string }) => asked.method === "POST" && /\/(sketches|features)$/.test(asked.path);
  const from = front.seen.length;
  front.answer((asked) => (isShape(asked) ? BUSY : null));
  await page.mouse.click(760, 340);
  await page.mouse.click(820, 380);
  await expect(page.locator("[data-waiting]")).toHaveCount(2);
  await expect(waitingLine(page)).toHaveText("Not saved yet. Trying again…");
  // The words stand below the open bar, not behind it.
  const chip = (await page.locator("[data-save-status-chip]").boundingBox())!, bar = (await page.locator("[data-draw-bar]").boundingBox())!;
  expect(chip.y).toBeGreaterThan(bar.y + bar.height);
  await page.waitForTimeout(4_000);
  await expect(page.locator("[data-waiting]")).toHaveCount(2);
  await expect(page.getByText(/could not be saved|Request failed|The server is busy/)).toHaveCount(0);

  front.answer(null);
  await expect(page.locator("[data-waiting]")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText("2 points", { exact: true })).toBeVisible({ timeout: 20_000 });
  const sketches = (await api(page, "GET", `/api/maps/${map}/sketches`)) as { rowCount: number }[];
  expect(sketches.map(({ rowCount }) => rowCount)).toEqual([2]);
  expect(front.seen.slice(from).filter(isShape).filter((asked) => asked.status !== 503)).toHaveLength(2);
});

test("a form, a query and an upload say in the app's own words that the server is busy, and are not sent twice", async ({ page }) => {
  // The assistant, where it stands open, names the last run beside its box.
  const busy = page.getByRole("alert").filter({ hasText: "The server is busy. Try again in a moment." });
  let from = 0;
  const posts = (path: string) => front.seen.slice(from).filter((asked) => asked.method === "POST" && asked.path.startsWith(path)).length;
  const goTo = async (path: string) => { front.answer(null); await page.goto(`${front.url}${path}`); from = front.seen.length; };
  const refuse = (path: string) => front.answer((asked) => (asked.method === "POST" && asked.path.startsWith(path) ? { status: 503, retryAfter: 1, body: "<html>Come back later</html>" } : null));

  await test.step("a form", async () => {
    await goTo("/projects");
    await listAnswered(page);
    await page.getByRole("button", { name: "New project", exact: true }).click();
    refuse("/api/projects");
    await page.getByLabel("Name", { exact: true }).fill(`Harbour ${runId}`);
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(busy).toBeVisible();
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue(`Harbour ${runId}`);
    await page.waitForTimeout(3_000);
    expect(posts("/api/projects")).toBe(1);
  });
  await test.step("a query", async () => {
    await goTo("/sql");
    await page.locator(".cm-content").click();
    await page.keyboard.type("SELECT 1 AS one");
    refuse("/api/query");
    await page.keyboard.press("ControlOrMeta+Enter");
    // Said once, with no detail under it that says it again.
    await expect(busy).toBeVisible();
    await expect(page.getByText("Technical detail")).toHaveCount(0);
    await page.waitForTimeout(3_000);
    expect(posts("/api/query")).toBe(1);
  });
  await test.step("an upload", async () => {
    await goTo("/data");
    await listAnswered(page);
    await page.getByRole("button", { name: "Add data" }).first().click();
    refuse("/api/tables");
    await page.locator('input[type="file"]').setInputFiles({ name: `berths_${runId}.csv`, mimeType: "text/csv", buffer: Buffer.from("lon,lat\n13,52\n") });
    await expect(busy).toBeVisible();
    await expect(page.getByText(/may still have imported/)).toHaveCount(0);
    await page.waitForTimeout(3_000);
    expect(posts("/api/tables")).toBe(1);
  });
});
