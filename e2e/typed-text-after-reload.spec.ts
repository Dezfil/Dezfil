import { expect, test, type Page } from "@playwright/test";
import { closeAll, createMapWithLayer, createProject, invitePerson, PASSWORD, runTag, share, type Person } from "./sharing-support";
import { patchLayer, patchMap, publishMap, routeHouse } from "./support";

/**
 * What was typed in a map and not saved (a query, a tool, a widget) is there
 * again after a reload, after Back and Forward, and after the map was left in
 * a browser that asks no question. It is in the tab alone, and gone from it
 * with the session, whichever tab or server ended that.
 *
 * Needs a server with a fresh data folder, as the other journeys do.
 */

const tag = runTag();
const SQL = "SELECT 1 AS kept_query, ST_Point(8.2, 50.1) AS geom", NOTE = "Counted by the city";
let person: Person, mapId: string, layerId: string;

test.beforeEach(async ({ browser, request, baseURL }, { testId }) => {
  person = await invitePerson(browser, request, baseURL!, "Lena", `${tag}${testId.slice(-4).replace(/[^a-z0-9]/g, "0")}`);
  const map = await createMapWithLayer(person, "Typed", [{ name: "Stops", sql: "SELECT 1 AS n, ST_Point(8.24, 50.08) AS geom" }]);
  mapId = map.id; layerId = map.layers[0];
  await routeHouse(person.context, { basemapStyleStub: true });
});
test.afterEach(async () => { await closeAll([person]); });

const query = (page: Page) => page.getByRole("textbox", { name: "New layer SQL" });
const distance = (page: Page) => page.locator("[data-param='distance']");
const addLayer = (page: Page) => page.getByRole("button", { name: "Add layer", exact: true }).first().click();
const tab = (page: Page, name: RegExp) => page.getByRole("tablist", { name: "Builder panels" }).getByRole("tab", { name }).click();
const readable = (page: Page) => page.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }]));
const ready = (page: Page) => expect(page.locator("[data-layer-select]")).toBeVisible();
const fromTheList = (page: Page) => page.getByRole("link", { name: /Typed/ }).first().click();
/** As on a phone that puts a page away without asking anybody. */
const neverAsks = (page: Page) => page.addInitScript(() => { window.addEventListener("beforeunload", (event) => event.stopImmediatePropagation()); });

async function open(): Promise<Page> {
  const page = await person.context.newPage();
  await neverAsks(page);
  await page.goto("/maps");
  await fromTheList(page);
  await ready(page);
  return page;
}
async function typeAll(page: Page) {
  await addLayer(page);
  await page.getByRole("dialog").getByRole("button", { name: "SQL query" }).click();
  await query(page).click();
  await page.keyboard.insertText(SQL);
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  await page.locator("[data-tools-control]").click();
  await page.locator("[data-operation='buffer']").click();
  await distance(page).fill("345");
  await page.locator("[data-drawer-dismiss]").click();
  await tab(page, /^Widgets/);
  await page.getByRole("button", { name: "Add widget" }).click();
  await page.locator('[data-add-type="note"]').click();
  await page.locator("[data-widget-form] textarea").fill(NOTE);
}
async function findAll(page: Page) {
  await ready(page);
  // Nothing typed is on the map, and the tab that holds the note says so.
  await expect(page.locator("[data-widget-card]")).toHaveCount(0);
  await tab(page, /^Widgets, unsaved changes$/);
  await page.locator("[data-widget-waiting]").click();
  await expect(page.locator("[data-widget-form] textarea")).toHaveValue(NOTE);
  await page.locator("[data-tools-control]").click();
  await expect(distance(page)).toHaveValue("345");
  await page.locator("[data-drawer-dismiss]").click();
  await addLayerTab(page);
  await expect(query(page)).toHaveText(SQL);
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
}
const addLayerTab = async (page: Page) => { await tab(page, /^Layers/); await addLayer(page); };
const signedOut = (page: Page) => expect(page).toHaveURL(/\/sign-in/, { timeout: 15_000 });
const signOut = async (page: Page) => {
  // Sign out stands behind the picture until the rail's end has the focus.
  const button = page.getByRole("button", { name: "Sign out", exact: true });
  await button.focus();
  await button.press("Enter");
  // It asks first where another tab answers in time that it holds something typed.
  const anyway = page.getByRole("button", { name: "Sign out anyway" });
  await expect(async () => {
    if (await anyway.isVisible()) await anyway.click();
    await expect(page).toHaveURL(/\/sign-in/, { timeout: 500 });
  }).toPass({ timeout: 15_000 });
};

test("is there again after a reload, after leaving the map without a question, and after Back and Forward", async () => {
  const page = await open();
  await typeAll(page);
  await test.step("a reload", async () => { await page.reload(); await findAll(page); });
  await test.step("the map's own way back to the list, and the list's to the map", async () => {
    await page.getByRole("link", { name: "Maps", exact: true }).first().click();
    await page.waitForURL(/\/maps$/);
    await fromTheList(page);
    await findAll(page);
  });
  await test.step("Back, and Forward", async () => {
    await page.goBack();
    await page.waitForURL(/\/maps$/);
    await page.goForward();
    await findAll(page);
  });
  await test.step("once it is given up it stays away", async () => {
    await addLayerTab(page);
    await page.getByRole("dialog").getByRole("button", { name: "Start fresh" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
    await page.locator("[data-tools-control]").click();
    await page.getByRole("button", { name: "Start fresh" }).click();
    await page.locator("[data-drawer-dismiss]").click();
    await tab(page, /^Widgets/);
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(await readable(page)).not.toMatch(/kept_query|345|by the city/);
    await page.reload();
    await ready(page);
    await expect(page.getByRole("tab", { name: "Widgets", exact: true })).toBeVisible();
  });
});

test("a layer's query typed before somebody else changed it says so after a reload", async () => {
  const page = await open();
  const openSource = async () => {
    await page.getByRole("button", { name: "Layer menu", exact: true }).first().click();
    await page.getByRole("menuitem", { name: "Edit source" }).click();
  };
  const editor = page.getByRole("textbox", { name: "Layer SQL query" });
  await openSource();
  await editor.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(SQL);
  const elsewhere = await person.context.newPage();
  await elsewhere.goto("/maps");
  await patchLayer(elsewhere, layerId, { sql: "SELECT 2 AS n, ST_Point(8.25, 50.08) AS geom" });
  await page.reload();
  await ready(page);
  await openSource();
  await expect(editor).toHaveText(SQL);
  await expect(page.locator("[data-query-outdated]")).toBeVisible();
});

test("a note that two people changed says so after a reload, and Cancel shows the other one", async ({ browser, request, baseURL }) => {
  const ben = await invitePerson(browser, request, baseURL!, "Ben", `${tag}ben`);
  try {
    await share(person, await createProject(person, `Typed ${tag}`, { addMaps: [mapId] }), ben, "editor");
    const note = (text: string) => ({ widgets: [{ id: "about", type: "note", layerId: null, title: "About", field: null, agg: "count", aggField: null, unit: null, note: text, format: null, visible: true }] });
    const his = await ben.context.newPage();
    await his.goto("/maps");
    await patchMap(his, mapId, note("Counted by hand"));
    const page = await open();
    const editor = page.locator("[data-widget-form] textarea"), row = page.locator("[data-widget-head]");
    await tab(page, /^Widgets/);
    await row.click();
    await editor.fill(NOTE);
    await patchMap(his, mapId, note("Counted by Ben"));
    await page.reload();
    await ready(page);
    await tab(page, /^Widgets, unsaved changes$/);
    await row.click();
    await expect(editor).toHaveValue(NOTE);
    await expect(page.locator("[data-widget-outdated]")).toBeVisible();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.locator("[data-widget-card]")).toContainText("Counted by Ben");
    await row.click();
    await expect(editor).toHaveValue("Counted by Ben");
    await expect(page.locator("[data-widget-outdated]")).toHaveCount(0);
  } finally { await closeAll([ben]); }
});

test("is out of the tab once another tab signs out, on a map and on a published page, and stays out after signing in again", async () => {
  const onMap = await open(), onPublic = await open();
  const token = await publishMap(onMap, mapId);
  for (const page of [onMap, onPublic]) { await page.reload(); await ready(page); await typeAll(page); }
  await onPublic.goto(`/v/${token}`);
  await onMap.reload();
  await ready(onMap);
  for (const page of [onMap, onPublic]) expect(await readable(page)).toMatch(/kept_query[\s\S]*by the city|by the city[\s\S]*kept_query/);

  const other = await person.context.newPage();
  await other.goto("/maps");
  await signOut(other);
  await signedOut(onMap);
  for (const page of [onMap, onPublic]) await expect.poll(() => readable(page)).not.toMatch(/kept_query|345|by the city/);

  await onMap.getByLabel("Email").fill(person.email);
  await onMap.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await onMap.getByRole("button", { name: "Sign in", exact: true }).click();
  await onMap.waitForURL((url) => !url.pathname.startsWith("/sign-in"));
  await onMap.goto(`/maps/${mapId}`);
  await ready(onMap);
  await expect(onMap.getByRole("tab", { name: "Widgets", exact: true })).toBeVisible();
  await addLayer(onMap);
  await expect(onMap.getByRole("dialog")).toBeVisible();
  await expect(query(onMap)).toHaveCount(0);
});

test("is out of the tab on the sign-in page where the session ended while the tab stood elsewhere", async () => {
  const page = await open();
  await typeAll(page);
  await page.reload();
  await ready(page);
  expect(await readable(page)).toContain("kept_query");
  await page.goto("about:blank");
  expect((await person.api.post("/api/auth/sign-out")).status()).toBe(200);
  await page.goto(`/maps/${mapId}`);
  await signedOut(page);
  expect(await readable(page)).not.toMatch(/kept_query|345|by the city/);
});

test("is out of the tab on a map whose session the server ended, and on a published page in another one", async () => {
  const page = await open(), onPublic = await open();
  const token = await publishMap(page, mapId);
  for (const each of [page, onPublic]) {
    await each.reload(); await ready(each);
    await typeAll(each);
    await expect.poll(() => readable(each)).toMatch(/by the city/);
  }
  await onPublic.goto(`/v/${token}`);
  expect(await readable(onPublic)).toMatch(/by the city/);
  await page.bringToFront();
  expect((await person.api.post("/api/auth/sign-out")).status()).toBe(200);
  // The page looks at the session each time it is looked at.
  await page.evaluate(() => window.dispatchEvent(new Event("focus"))).catch(() => {});
  await signedOut(page);
  // Nobody tells a published page that a session is over; the sign-in page does.
  for (const each of [page, onPublic]) await expect.poll(() => readable(each)).not.toMatch(/kept_query|345|by the city/);
});
