import { test, expect, type Browser, type Page } from "@playwright/test";
import { seedCsv, routeHouse } from "./support";

/**
 * A date reads the same whatever language the browser speaks. One person
 * opens the same screens in an American, a German and a Japanese browser,
 * which would each write it another way, and reads the same words.
 */

const runId = Date.now().toString(36);
const TABLE = `one_way_${runId}`;
const DAY = "\\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \\d{4}";

async function inLanguage<T>(browser: Browser, locale: string, read: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ locale, storageState: ".claude/browser-auth.json" });
  try {
    await routeHouse(context, { basemapStyleStub: true });
    const page = await context.newPage();
    expect(await page.evaluate(() => navigator.language)).toBe(locale);
    return await read(page);
  } finally { await context.close(); }
}

test("a day and an exact time read the same in every browser language", async ({ browser, page }) => {
  await page.goto("/data");
  await seedCsv(page, TABLE, "name,lng,lat\nBuoy A,7.10,53.52\n");
  const seen: Record<string, string>[] = [];
  for (const locale of ["en-US", "de-DE", "ja-JP"]) {
    seen.push(await inLanguage(browser, locale, async (reader) => {
      await reader.goto(`/tables/${TABLE}`);
      const chip = reader.getByRole("button", { name: "updated just now" });
      const hint = reader.getByRole("tooltip").filter({ hasText: /^\d{1,2} \S+ \d{4}, / });
      await expect(hint).toBeHidden();
      await chip.click();
      await expect(hint).toBeVisible();
      const exact = await hint.innerText();
      await reader.goto("/users");
      const own = reader.locator("button[aria-expanded]").filter({ has: reader.getByText("You", { exact: true }) });
      await expect(own).toHaveCount(1);
      const day = (await own.innerText()).match(new RegExp(DAY))?.[0] ?? "";
      return { exact, day };
    }));
  }
  expect(seen[0].exact).toMatch(new RegExp(`^${DAY}, \\d{2}:\\d{2}$`));
  expect(seen[0].day).toMatch(new RegExp(`^${DAY}$`));
  expect(seen[1]).toEqual(seen[0]);
  expect(seen[2]).toEqual(seen[0]);
});

/** The three lists that sort by the last change, with the key each saves it
 * under and another choice, so that what comes back is not the default. */
for (const [path, screen, key, other] of [["/maps", "maps", "edited", "name"], ["/workflows", "workflows", "edited", "name"], ["/projects", "projects", "updated", "name"]] as const) {
  test(`the sort by the last change is saved and comes back under its new name on ${path}`, async ({ page, request }) => {
    const saved = async () => (await (await request.get("/api/settings")).json()).viewPrefs?.[screen]?.sort;
    const sort = page.getByLabel("Sort");
    const choose = async (value: string) => {
      await sort.selectOption(value);
      await expect.poll(saved).toBe(value);
    };
    await page.goto(path);
    await choose(other);
    await page.reload();
    await expect(sort).toHaveValue(other);
    await sort.selectOption({ label: "Recently changed" });
    await expect.poll(saved).toBe(key);
    await page.reload();
    await expect(sort).toHaveValue(key);
    await expect(sort.locator("option:checked")).toHaveText("Recently changed");
  });
}
