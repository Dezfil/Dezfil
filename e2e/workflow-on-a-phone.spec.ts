// A workflow on a phone is a list: what it reads, its steps in the order they
// run, and what the last runs left behind. A step opens on its rows, Run all
// asks what it asks in a wide window, and whoever may only look finds nothing
// to run. The canvas of a wide window comes back as it was.
//
// Run against a fresh scratch instance.
import { test, expect, type Page } from "@playwright/test";
import { browserApi, readThenWriteBrowserSetup } from "./edit-basis";
import { closePages, DESK, faults, FRAMES, person, underFinger, WIDE } from "./phone-page-support";
import { closeAll, createProject, invitePerson, runTag, share, type Person } from "./sharing-support";
import { seedCsv, trackConsole } from "./support";
import { isAllowedConsoleError } from "./console-allowlist";

const tag = runTag();
const TABLE = `springs_${tag}`;
const NAME = `Springs in dry years and in wet ones ${tag}`;
let workflow = "", viewer: Person | undefined;

const step = (page: Page, name: string) => page.locator("[data-step]").filter({ hasText: name });
const opener = (page: Page, name: string) => step(page, name).locator("button[aria-expanded]");
const runAll = (page: Page) => page.getByRole("button", { name: "Run all", exact: true });

test.beforeAll(async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL!, WIDE, DESK);
  await page.goto("/tables");
  await seedCsv(page, TABLE, `name,yield,lon,lat\n${Array.from({ length: 30 }, (_, i) => `Spring ${i},${i},${80 + i / 50},${7 + i / 50}`).join("\n")}\n`);
  const made = await browserApi(page, "POST", "/api/recipes", { name: NAME });
  expect(made.status).toBe(201);
  workflow = (made.json.recipe as { id: string }).id;
  // The step that reads the other one was added first, and came to read it
  // later: the order of the list is the run's, not that of the adding.
  const steps: string[] = [];
  const write = async (method: "POST" | "PATCH", step: string, parameters: { sql: string; name: string }) => {
    const done = await readThenWriteBrowserSetup(page, `/api/recipes/${workflow}`, () => ({ method, path: `/api/recipes/${workflow}/steps${step}`, body: { operation: "sql_step", parameters } }));
    expect(done.status, JSON.stringify(done.json)).toBeLessThan(300);
    steps.push((done.json.step as { id: string }).id);
  };
  await write("POST", "", { sql: `SELECT name FROM ${TABLE}`, name: `names_${tag}` });
  await write("POST", "", { sql: `SELECT * FROM ${TABLE} WHERE yield > 9`, name: `strong_${tag}` });
  await write("PATCH", `/${steps[0]}`, { sql: `SELECT name FROM strong_${tag}`, name: `names_${tag}` });
  viewer = await invitePerson(browser, page.request, baseURL!, "Marta", tag);
  const mine = (await (await page.request.get("/api/account")).json()).account;
  const owner = { ...mine, api: page.request } as Person;
  const project = await createProject(owner, `Springs ${tag}`, { addRecipes: [workflow] });
  await share(owner, project, viewer, "viewer");
  await closePages();
});
test.afterEach(closePages);
test.afterAll(() => closeAll([viewer]));

test("runs from the list, and shows a step's rows under it", async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL!, FRAMES[0]);
  const errors = trackConsole(page);
  await page.goto(`/workflows/${workflow}`);
  await expect(page.locator("[data-step]")).toHaveCount(2, { timeout: 60_000 });
  await expect(page.locator("header")).toBeHidden();
  await expect(page.locator(".react-flow")).toHaveCount(0);
  expect(await page.locator("[data-step] code").allTextContents()).toEqual([`strong_${tag}`, `names_${tag}`]);
  await expect(page.locator(`[data-source="${TABLE}"]`)).toContainText("30 rows");
  expect(await faults(page), "before a run").toEqual([]);

  await runAll(page).tap();
  const question = page.getByRole("dialog");
  await expect(question).toContainText(`strong_${tag}`);
  expect(await faults(page), "the question").toEqual([]);
  await question.getByRole("button", { name: /^Run 2 / }).tap();
  await expect(step(page, `names_${tag}`)).toContainText("20 rows", { timeout: 60_000 });
  await expect(page.getByRole("status").filter({ hasText: "Completed" })).toBeVisible();

  await opener(page, `strong_${tag}`).tap();
  await expect(step(page, `strong_${tag}`).getByRole("table")).toContainText("Spring 10");
  for (const frame of FRAMES) {
    await page.setViewportSize(frame);
    expect(await faults(page), `a step's rows at ${frame.width}`).toEqual([]);
  }
  // The same rows are there after a look at another page.
  await page.goto("/data");
  await page.goBack();
  await expect(step(page, `strong_${tag}`).getByRole("table")).toBeVisible({ timeout: 60_000 });
  await step(page, `strong_${tag}`).getByRole("button", { name: "Hide rows" }).tap();
  await expect(opener(page, `strong_${tag}`)).toBeFocused();
  await expect(page.getByText("needs a wider window")).toBeVisible();
  expect(errors.filter((e) => !isAllowedConsoleError(e.text, e.url))).toEqual([]);
});

test("is read by a Viewer, who has nothing to run", async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL!, FRAMES[1], { storageState: await viewer!.context.storageState() });
  await page.goto(`/workflows/${workflow}`);
  await expect(page.locator("[data-step]")).toHaveCount(2, { timeout: 60_000 });
  await expect(page.getByText("View only")).toBeVisible();
  await expect(runAll(page)).toHaveCount(0);
  await expect(page.getByText("needs a wider window")).toHaveCount(0);
  await opener(page, `strong_${tag}`).tap();
  expect(await faults(page)).toEqual([]);
});

test("stores a name that was being typed as the window gets narrow, and says on the way out that it waits", async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL!, WIDE, DESK);
  const name = `Springs ${tag}, typed while the window got narrow`;
  await page.goto("/workflows");
  await page.getByText(NAME).first().click({ timeout: 60_000 });
  await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("button", { name: NAME, exact: true }).click({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Workflow name" }).fill(name);
  let release = () => {};
  const held = new Promise<void>((go) => { release = go; });
  await page.route(`**/api/recipes/${workflow}`, async (route) => {
    if (route.request().method() === "PATCH") await held;
    await route.continue();
  });
  await page.setViewportSize(FRAMES[0]);
  await expect(page.locator("[data-step]")).toHaveCount(2);
  await page.getByRole("link", { name: "Back", exact: true }).click();
  // The canvas has a line for this as well, which nobody sees under the list.
  const says = page.locator("[data-step-wait]");
  await expect(says).toHaveText("Saving your change…");
  await expect(says).toHaveCSS("opacity", "1");
  release();
  await expect(page).toHaveURL(/\/workflows$/);
  await expect(page.getByText(name).first()).toBeVisible();
});

test("gives a wide window its canvas back as it was", async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL!, WIDE, DESK);
  await page.goto(`/workflows/${workflow}`);
  const node = page.locator(".react-flow__node").filter({ hasText: `names_${tag}` });
  await expect(node).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-workflow-reading]")).toHaveCount(0);
  await node.evaluate((el) => { (el as HTMLElement & { was?: boolean }).was = true; });
  await page.setViewportSize(FRAMES[0]);
  await expect(page.locator("[data-step]")).toHaveCount(2);
  expect(await faults(page)).toEqual([]);
  // The canvas under the list is out of a finger's reach, whatever the styles
  // of something on it say, and out of reach of the keys too.
  await page.locator("[data-aside]").evaluate((el) => {
    const over = Object.assign(document.createElement("a"), { href: "#over", textContent: "Over everything" });
    over.style.cssText = "position:fixed;inset:0;z-index:99;visibility:visible;pointer-events:auto";
    (el.firstElementChild ?? el).append(over);
  });
  expect(await underFinger(page, "[data-aside]")).toEqual([]);
  await expect(page.locator("[data-aside]")).toHaveCSS("opacity", "0");
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest("[data-aside]"))).toBe(false);
  }
  await page.locator('[href="#over"]').evaluate((el) => el.remove());
  await page.setViewportSize(WIDE);
  await expect(node).toBeVisible();
  expect(await node.evaluate((el) => (el as HTMLElement & { was?: boolean }).was)).toBe(true);
  await expect(page.locator("[data-phone-top]")).toHaveCount(0);
  await expect(page.locator("header")).toBeVisible();
});
