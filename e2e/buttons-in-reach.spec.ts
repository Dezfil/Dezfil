// What a finger has to reach and an eye has to see where a screen is small,
// measured where it is laid out: nothing of it shows in a unit test.
//
// Run against a fresh scratch instance.
import { test, expect, type Locator } from "@playwright/test";
import { closePages, DESK, person } from "./phone-page-support";
import type { Frame } from "./small-screen-support";
import { seedCsv } from "./support";
import { closeAll, createProject, invitePerson, runTag, share, type Person } from "./sharing-support";

const UPRIGHT: Frame = { width: 390, height: 844 };
const TABLET: Frame = { width: 1024, height: 768 };
const tag = Date.now().toString(36);

test.beforeAll(async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL!, { width: 1280, height: 800 }, DESK);
  await page.goto("/maps");
  await seedCsv(page, `trees_${tag}`, `name,lon,lat\n${[1, 2, 3, 4, 5].map((i) => `Tree ${i},13.${i},52.5`).join("\n")}\n`);
  await closePages();
});
test.afterEach(closePages);

test.describe("in Share", () => {
  const people: Person[] = [];
  test.afterAll(() => closeAll(people));

  test("the cross that takes a person out shows without a mouse, a finger wide", async ({ browser, request, baseURL }) => {
    const run = runTag();
    const mara = await invitePerson(browser, request, baseURL!, "Mara", run);
    people.push(mara);
    const page = await person(browser, baseURL!, UPRIGHT);
    await page.goto("/projects");
    const me = { api: page.request } as Person;
    const project = await createProject(me, `Tram corridors ${run}`);
    await share(me, project, mara, "editor");
    for (const frame of [UPRIGHT, { width: 360, height: 740 }, { width: 320, height: 568 }]) {
      await page.setViewportSize(frame);
      await page.goto(`/projects/${project}`);
      await page.getByRole("button", { name: "Share", exact: true }).tap();
      const cross = page.getByRole("button", { name: `Remove ${mara.name}` });
      await expect(cross).toBeVisible();
      await expect(cross, `at ${frame.width}`).toHaveCSS("opacity", "1");
      expect(await answersAt(cross, 21), `at ${frame.width}`).toBe(true);
      const sheet = (await page.getByRole("dialog", { name: /^Share / }).boundingBox())!, box = (await cross.boundingBox())!;
      expect(box.x + box.width, `at ${frame.width}`).toBeLessThanOrEqual(sheet.x + sheet.width);
      const role = page.getByRole("button", { name: `${mara.name}, Editor` });
      await expect(role).toBeVisible();
      // The name is whole, or it is cut where the role begins and not before.
      const name = page.locator("[data-member]").filter({ has: cross }).getByText(mara.name, { exact: true }), from = (await name.boundingBox())!;
      const whole = await name.evaluate((el) => el.scrollWidth <= el.clientWidth);
      expect(whole || (await role.boundingBox())!.x - from.x - from.width < 16, `the name at ${frame.width}`).toBe(true);
      const sqlName = (await page.locator("[data-member]").filter({ has: cross }).locator("small > *").first().boundingBox())!;
      expect(sqlName.x + sqlName.width, `the name in SQL at ${frame.width}`).toBeLessThanOrEqual((await role.boundingBox())!.x);
      await page.keyboard.press("Escape");
    }
  });
});

/** Whether a control answers a finger this far from its middle, each way. */
const answersAt = (control: Locator, far: number) => control.evaluate((el, far) => {
  const { left, top, width, height } = el.getBoundingClientRect(), x = left + width / 2, y = top + height / 2;
  return [[0, 0], [far, 0], [-far, 0], [0, far], [0, -far]].every(([dx, dy]) => {
    const met = document.elementFromPoint(x + dx, y + dy);
    return met !== null && el.contains(met);
  });
}, far);

test("on a tablet what a row does shows without a mouse", async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL!, TABLET);
  await page.goto("/sql");
  const row = page.locator(`[data-name="trees_${tag}"]`);
  await expect(row).toBeVisible({ timeout: 60_000 });
  for (const name of ["Open as SQL", "Insert at the cursor"]) await expect(row.getByRole("button", { name })).toBeVisible();
  // The number of its rows stays beside them.
  await expect(row.getByText("5", { exact: true })).toBeVisible();
  await page.locator(".cm-content").click();
  await page.keyboard.insertText("SELECT 1 AS one");
  await page.getByRole("button", { name: "Run query" }).tap();
  await page.getByRole("tab", { name: /^History/ }).tap();
  await page.touchscreen.tap(700, 200);
  for (const name of ["Run again", "Remove from history"]) await expect(page.locator("[data-history-card]").first().getByRole("button", { name })).toBeVisible();
});
