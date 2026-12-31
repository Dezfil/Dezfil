import { test, expect, type Dialog, type Page } from "@playwright/test";
import { routeHouse } from "./support";
import { readThenWriteRequestSetup } from "./edit-basis";
import { closeAll, createProject, invitePerson, runTag, share, type Person } from "./sharing-support";

async function leaveBuilder(page: Page, accept: boolean) {
  const originalURL = page.url();
  const warnings: string[] = [];
  const handle = async (dialog: Dialog) => {
    warnings.push(dialog.type());
    await (accept ? dialog.accept() : dialog.dismiss());
  };
  page.on("dialog", handle);
  try {
    await Promise.all([
      page.waitForEvent("dialog"),
      page.locator('a[href="/maps"]').first().click({ noWaitAfter: true }),
    ]);
    await expect(page).toHaveURL(accept ? new URL("/maps", originalURL).href : originalURL);
    expect(warnings).toEqual(["beforeunload"]);
  } finally {
    page.off("dialog", handle);
  }
}

for (const sameAccount of [true, false]) test(`builder keeps refused SQL and legend until explicit reload (${sameAccount ? "two tabs" : "two people"})`, async ({ browser, request, baseURL }) => {
  const people: Person[] = [];
  try {
    const tag = runTag();
    const ada = await invitePerson(browser, request, baseURL!, "Ada", tag); people.push(ada);
    const bo = sameAccount ? ada : await invitePerson(browser, request, baseURL!, "Bo", tag);
    if (!sameAccount) people.push(bo);
    const made = await ada.api.post("/api/maps", { data: { name: `Harbour ${tag}` } }); expect(made.status()).toBe(201);
    const map = await made.json(), mapPath = `/api/maps/${map.id}`;
    const created = await readThenWriteRequestSetup(ada.api, mapPath, () => ({ method: "POST", path: `${mapPath}/layers`, options: { data: { name: "Berths", sql: "SELECT ST_Point(13, 52) AS geometry" } } }));
    expect(created.status()).toBe(201); const layer = await created.json();
    const project = await createProject(ada, `Project ${tag}`, { addMaps: [map.id] });
    if (!sameAccount) await share(ada, project, bo, "editor");
    await routeHouse(ada.context, { basemapStyleStub: true });
    if (!sameAccount) await routeHouse(bo.context, { basemapStyleStub: true });
    await ada.context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const page = await ada.context.newPage(), other = await bo.context.newPage();
    await page.goto(`/maps/${map.id}`); await other.goto(`/maps/${map.id}`);
    const row = page.locator("li", { hasText: "Berths" });
    const otherRow = other.locator("li", { hasText: "Berths" });
    await expect(row.getByRole("button", { name: "Layer menu", exact: true })).toBeVisible();
    await expect(otherRow.getByRole("button", { name: "Layer menu", exact: true })).toBeVisible();
    const changed = await readThenWriteRequestSetup(bo.api, mapPath, () => ({ method: "PATCH", options: { data: { name: "Accepted elsewhere" } } }));
    expect(changed.status()).toBe(200);
    let writes = 0;
    page.on("request", req => { if (req.method() === "PATCH" && req.url().includes(`/api/layers/${layer.id}`)) writes++; });
    // The legend's title is on its way while the query is edited: once the
    // page hears that the map is another by now, it takes no more changes.
    let answer = () => {};
    const held = new Promise<void>((resolve) => { answer = resolve; });
    await page.route(`**/api/layers/${layer.id}`, async (route) => { if (route.request().method() === "PATCH") await held; await route.continue(); });
    const title = page.getByRole("textbox", { name: "Legend title, Berths" });
    await page.getByRole("tab", { name: "Legend", exact: true }).click();
    await title.fill("Draft legend");
    await title.press("Tab");
    await page.getByRole("tab", { name: "Layers", exact: true }).click();
    await row.getByRole("button", { name: "Layer menu", exact: true }).click();
    await page.getByRole("menuitem", { name: "Edit source" }).click();
    const sql = "SELECT ST_Point(14, 53) AS geometry";
    const editor = page.getByRole("textbox", { name: "Layer SQL query" });
    await editor.fill(sql); await page.getByRole("button", { name: "Update layer", exact: true }).click();
    answer();
    const faster = sameAccount ? "You saved a newer version of this map somewhere else" : "Bo saved a newer version of this map";
    await expect(page.locator("[data-stale-source]")).toContainText(faster);
    await expect(page.locator("[data-stale-source]")).toContainText("So this query can’t be saved here. Copy it, close this window and reload the map.");
    await expect(page.getByRole("button", { name: "Update layer", exact: true })).toBeDisabled();
    await expect(editor).toHaveText(sql);
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.unroute(`**/api/layers/${layer.id}`);
    // It keeps what was typed, and stays readable.
    await page.getByRole("tab", { name: "Legend, unsaved changes", exact: true }).click();
    await expect(title).toHaveValue("Draft legend");
    await expect(title).toBeDisabled();
    const notice = page.locator("[data-stale-recovery]");
    await expect(page.locator("[data-unsaved]").first()).toBeVisible();
    await expect(notice).toContainText(faster);
    await expect(notice).toContainText("Your changes to Berths are not saved. They are still here, marked unsaved.");
    expect(writes).toBe(1);
    await notice.getByRole("button", { name: "Reload…", exact: true }).click();
    await expect(notice).toContainText(`${sameAccount ? "You get the version you saved somewhere else." : "You get the version Bo saved."} You lose:`);
    await expect(notice.locator("[data-state-list] li")).toHaveText([/^Berths: SQLSELECT ST_Point\(14, 53\) AS geometry/, /^Berths: legend titleDraft legend/]);
    await notice.getByRole("button", { name: "Copy SQL" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(sql);
    await notice.getByRole("button", { name: "Copy title" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("Draft legend");
    await page.route(`**${mapPath}`, route => route.request().method() === "GET" ? route.fulfill({ status: 503, json: { error: { message: "Reload unavailable" } } }) : route.continue());
    await notice.getByRole("button", { name: "Drop my changes and reload" }).click();
    await expect(notice).toContainText("Couldn’t reload");
    await expect(notice).toContainText("Your changes are still here.");
    await expect(page.getByRole("textbox", { name: "Legend title, Berths" })).toHaveValue("Draft legend");
    await test.info().attach("builder-stale", { body: await page.screenshot(), contentType: "image/png" });
    await page.unroute(`**${mapPath}`);
    // A cancelled departure leaves the refused draft in the same editor.
    await leaveBuilder(page, false);
    await expect(notice).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Legend title, Berths" })).toHaveValue("Draft legend");
    await notice.getByRole("button", { name: "Not now" }).click();
    await notice.getByRole("button", { name: "Reload…", exact: true }).click();
    await notice.getByRole("button", { name: "Copy SQL" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(sql);
    await notice.getByRole("button", { name: "Drop my changes and reload" }).click();
    await expect(notice).toHaveCount(0);
    await expect(page.locator("[data-unsaved]")).toHaveCount(0);
    expect(writes).toBe(1);
    const durable = await (await ada.api.get(mapPath)).json();
    expect(durable.layers[0].sql).toBe(layer.sql); expect(durable.layers[0].legendTitle).toBeNull();
    await expect(page.locator("#header-crumb-slot")).toContainText("Accepted elsewhere");
    if (!sameAccount) {
      await expect(page.locator("[data-last-changed]")).toContainText("Bo ·");
      await expect(page.getByRole("button", { name: /^Undo/ })).toHaveAttribute("aria-label", /Bo/);
    }
    // A deliberate new edit uses the newly loaded document and lands once.
    await page.getByRole("tab", { name: "Legend", exact: true }).click();
    await page.getByRole("textbox", { name: "Legend title, Berths" }).fill("Reapplied");
    await page.getByRole("textbox", { name: "Legend title, Berths" }).press("Tab");
    await expect.poll(async () => (await (await ada.api.get(mapPath)).json()).layers[0].legendTitle).toBe("Reapplied");
    expect(writes).toBe(2);
    // Accepting departure discards a refused draft without saving it.
    await readThenWriteRequestSetup(bo.api, mapPath, () => ({ method: "PATCH", options: { data: { name: "Later" } } }));
    await page.getByRole("textbox", { name: "Legend title, Berths" }).fill("Discard on departure");
    await page.getByRole("textbox", { name: "Legend title, Berths" }).press("Tab");
    await expect(notice).toBeVisible();
    const beforeDeparture = writes;
    await leaveBuilder(page, true);
    await page.goto(`/maps/${map.id}`);
    await expect(row.getByRole("button", { name: "Layer menu", exact: true })).toBeVisible();
    await expect(notice).toHaveCount(0);
    await expect(page.locator("[data-unsaved]")).toHaveCount(0);
    await page.getByRole("tab", { name: "Legend", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Legend title, Berths" })).toHaveValue("Reapplied");
    const afterDeparture = await (await ada.api.get(mapPath)).json();
    expect(afterDeparture.layers[0]).toMatchObject({ sql: layer.sql, legendTitle: "Reapplied" });
    expect(writes).toBe(beforeDeparture);
    // Retirement also clears a newly refused draft.
    await readThenWriteRequestSetup(bo.api, mapPath, () => ({ method: "PATCH", options: { data: { name: "Changed again" } } }));
    await page.getByRole("textbox", { name: "Legend title, Berths" }).fill("Private draft");
    await page.getByRole("textbox", { name: "Legend title, Berths" }).press("Tab");
    await expect(notice).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event("dezfil:account-changed")));
    await expect(page.getByRole("textbox", { name: "Legend title, Berths" })).toHaveCount(0);
  } finally { await closeAll(people); }
});
