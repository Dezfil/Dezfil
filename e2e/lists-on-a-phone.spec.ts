// Three lists that a phone shows in a form of their own: the tabs of Settings
// fold into one row, every person on the Users page is a card with all of
// their buttons in it, and Add data has its four sources two by two. Nothing
// is reached by pushing a page sideways, and every control has a finger's
// height.
//
// Run against a fresh scratch instance.
import { test, expect, type Page } from "@playwright/test";
import { closePages, DESK, faults, FRAMES, person, WIDE } from "./phone-page-support";
import { closeAll, invitePerson, runTag, type Person } from "./sharing-support";
import { trackConsole } from "./support";
import { isAllowedConsoleError } from "./console-allowlist";

const tag = runTag();
const TABS = ["API & MCP", "Assistant", "Appearance", "General", "Maps", "Libraries", "Workflows & SQL", "Publishing", "Data & services", "Limits", "Security", "System", "Account"];
let marta: Person | undefined;

test.beforeAll(async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL!, WIDE, DESK);
  marta = await invitePerson(browser, page.request, baseURL!, "Marta", tag);
  await closePages();
});
test.afterEach(closePages);
test.afterAll(() => closeAll([marta]));

const settings = (page: Page) => page.getByRole("navigation", { name: "Settings" });
const row = (page: Page) => settings(page).locator("button[aria-expanded]");
/** The page has the button at its head, or in the middle once it knows that it
 * is empty: then the one at its head goes, perhaps as it is pressed. */
const openAddData = async (page: Page) => {
  await page.goto("/data");
  await expect(async () => {
    await page.getByRole("button", { name: "Add data" }).filter({ visible: true }).first().click({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
};
/** Where the tab on screen begins. One tab gives way to the next in a step,
 * and in between neither has a place. */
const begins = async (page: Page) => (await page.locator("[data-tab]:not([hidden])").boundingBox())?.y ?? Infinity;

for (const frame of FRAMES) {
  test(`Settings brings the chosen tab into view at ${frame.width}`, async ({ browser, baseURL }) => {
    const page = await person(browser, baseURL!, frame);
    const errors = trackConsole(page);
    await page.goto("/settings/account");
    await expect(row(page)).toHaveText("Account", { timeout: 60_000 });
    for (const tab of TABS) {
      await row(page).tap();
      expect(await faults(page), `the list over ${tab}`).toEqual([]);
      await settings(page).getByRole("link", { name: tab, exact: true }).tap();
      await expect(row(page)).toHaveText(tab);
      await expect(row(page)).toHaveAttribute("aria-expanded", "false");
      await expect(page.locator("[data-tab]:not([hidden]) section").first()).toBeVisible();
      await expect.poll(() => begins(page), tab).toBeLessThan(240);
      expect(await faults(page), tab).toEqual([]);
    }
    await page.goBack();
    await expect(row(page)).toHaveText("System");
    expect(errors.filter((e) => !isAllowedConsoleError(e.text, e.url))).toEqual([]);
  });

  test(`Users shows each person whole at ${frame.width}`, async ({ browser, baseURL }) => {
    const page = await person(browser, baseURL!, frame);
    await page.goto("/users");
    const card = page.locator("button[aria-expanded]").filter({ hasText: marta!.name });
    await expect(card).toContainText(marta!.email, { timeout: 60_000 });
    await expect(card).toContainText("Member · Active");
    await card.tap();
    expect(await faults(page), "an open card").toEqual([]);
    for (const name of ["Reset password", "Make admin", "Deactivate"]) {
      const box = (await page.getByRole("button", { name, exact: true }).boundingBox())!;
      expect(box.x + box.width, name).toBeLessThanOrEqual(frame.width);
    }
    await page.getByRole("button", { name: "Deactivate", exact: true }).tap();
    const question = page.getByRole("dialog", { name: `Deactivate ${marta!.name}?` });
    await expect(question).toBeVisible();
    expect(await faults(page), "the question").toEqual([]);
    await question.getByRole("button", { name: "Cancel" }).tap();
    await expect(question).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Deactivate", exact: true })).toBeFocused();
    // What came of a tap is in view with its Undo, where the page is by then.
    await page.getByRole("button", { name: "Make admin", exact: true }).tap();
    const said = page.locator("[data-answer]");
    await expect(said).toContainText(`${marta!.name} is now an admin.`);
    await expect(said).toBeInViewport({ ratio: 1 });
    await said.getByRole("button", { name: "Undo" }).tap();
    await expect(said).toContainText(`${marta!.name} is no longer an admin.`);
    await expect(card).toBeFocused();
    await page.getByRole("button", { name: "Invite", exact: true }).tap();
    expect(await faults(page), "an invitation").toEqual([]);
  });

  test(`Add data has its four sources in view at ${frame.width}`, async ({ browser, baseURL }) => {
    const page = await person(browser, baseURL!, frame);
    await openAddData(page);
    const sources = page.getByRole("navigation", { name: "Data sources" });
    for (const name of ["Files", "Overture Maps", "OpenStreetMap", "PostGIS"]) {
      const source = sources.getByRole("button", { name: new RegExp(`^${name}`) });
      const box = (await source.boundingBox())!;
      expect(box.x + box.width, name).toBeLessThanOrEqual(frame.width);
      await source.tap();
      await expect(source).toHaveAttribute("aria-current", "true");
      expect(await faults(page), name).toEqual([]);
    }
    await expect(page.getByRole("button", { name: "Close", exact: true })).toHaveCount(1);
    await page.getByRole("button", { name: "Close", exact: true }).tap();
    await expect(sources).toHaveCount(0);
  });
}

// The narrowest phones and the lowest windows still have room for all of it.
for (const frame of [{ width: 320, height: 568 }, { width: 360, height: 640 }, { width: 667, height: 375 }, { width: 740, height: 360 }]) {
  test(`Add data keeps its words apart and its forms in view at ${frame.width} by ${frame.height}`, async ({ browser, baseURL }) => {
    const page = await person(browser, baseURL!, frame);
    await openAddData(page);
    const sources = page.getByRole("navigation", { name: "Data sources" });
    const spread = await sources.locator("button strong").evaluateAll((names) => names.map((name) => {
      const words = document.createRange();
      words.selectNodeContents(name);
      return [words.getBoundingClientRect().right, name.closest("button")!.getBoundingClientRect().right];
    }));
    expect(spread).toHaveLength(4);
    for (const [words, end] of spread) expect(words).toBeLessThanOrEqual(end);
    // A file of a kind nobody knows is refused in a sentence of its own.
    await page.locator('input[type="file"]').setInputFiles({ name: "wrong.xyz", mimeType: "application/octet-stream", buffer: Buffer.from("x") });
    const refusal = page.getByRole("dialog").getByRole("alert");
    await expect(refusal).toContainText("wrong.xyz");
    await expect(refusal).toBeInViewport({ ratio: 1 });
    const under = (await page.getByText("A file with several layers lands").boundingBox())!, box = (await refusal.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(under.y);
    for (const name of ["Overture Maps", "OpenStreetMap"]) {
      await sources.getByRole("button", { name: new RegExp(`^${name}`) }).tap();
      const act = page.getByRole("button", { name: "Import as table" }), first = page.getByText("Query Area", { exact: true });
      await expect(first).toBeVisible();
      const line = (await first.boundingBox())!, over = (await act.boundingBox())!;
      expect(line.y + line.height, name).toBeLessThan(over.y);
    }
  });
}

// On its side a phone has no height for the sources over the pane.
for (const frame of [{ width: 667, height: 375 }, { width: 740, height: 360 }, { width: 844, height: 390 }]) {
  test(`Add data has its sources beside the pane at ${frame.width} by ${frame.height}`, async ({ browser, baseURL }) => {
    const page = await person(browser, baseURL!, frame);
    await openAddData(page);
    const sources = page.getByRole("navigation", { name: "Data sources" }), close = page.getByRole("button", { name: "Close", exact: true });
    for (const name of ["PostGIS", "OpenStreetMap", "Overture Maps", "Files"]) {
      await sources.getByRole("button", { name: new RegExp(`^${name}`) }).tap();
      const beside = (await sources.boundingBox())!, way = (await close.boundingBox())!, window = (await page.getByRole("dialog").boundingBox())!;
      expect(way.x, name).toBeGreaterThan(beside.x + beside.width);
      expect(beside.height, name).toBeGreaterThan(window.height - 4);
      expect(window.x + window.width - (way.x + way.width), name).toBeLessThan(24);
      expect(await faults(page), name).toEqual([]);
    }
  });
}

test("a wide window has the column, the table and the rail as they were", async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL!, WIDE, DESK);
  await page.goto("/settings/account");
  await expect(settings(page).getByRole("link", { name: "System", exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(row(page)).toHaveCount(0);
  await page.goto("/users");
  await expect(page.getByText("Last sign-in", { exact: true })).toBeVisible({ timeout: 60_000 });
  await openAddData(page);
  await expect(page.getByText("Upload or read from a URL")).toBeVisible();
  await expect(page.locator("[data-phone-page]")).toHaveCount(0);
});
