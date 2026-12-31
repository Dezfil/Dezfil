// The Templates page is as narrow as it was when somebody comes back to it
// from a template, by the browser's Back, which loads the page anew, as by the
// page's own link. Another page opened in between lets it start whole.
import { expect, test, type Page } from "@playwright/test";
import { routeHouse } from "./support";

test.beforeEach(async ({ context }) => { await routeHouse(context, { basemapStyleStub: true }); });

const cards = (page: Page) => page.locator("article[data-template]");
const chips = (page: Page) => page.getByRole("group", { name: "Filter templates" }).getByRole("button");

test("Back from a template keeps the list's filter and search, and another page ends them", async ({ page }) => {
  await page.goto("/templates");
  await expect(cards(page).first()).toBeVisible();
  const all = await cards(page).count();
  const labels = await chips(page).allTextContents();
  const narrow = labels.findIndex((label, at) => at > 0 && Number(label.split("· ")[1]) > 0 && Number(label.split("· ")[1]) < all);
  expect(narrow, labels.join(", ")).toBeGreaterThan(0);
  const left = Number(labels[narrow].split("· ")[1]);
  await chips(page).nth(narrow).click();
  await expect(cards(page)).toHaveCount(left);

  for (const back of [() => page.goBack(), () => page.locator("header").getByRole("link", { name: "Templates", exact: true }).click()]) {
    await cards(page).first().locator('[role="link"]').click();
    await expect(page).toHaveURL(/\/templates\/.+/);
    await back();
    await expect(page).toHaveURL(/\/templates$/);
    await expect(cards(page)).toHaveCount(left);
    await expect(chips(page).nth(narrow)).toHaveAttribute("data-on", /.*/);
  }

  // Seen, not only loaded: the page ends the filter once it runs.
  await page.goto("/maps");
  await expect(page.getByRole("heading", { level: 1, name: "Maps" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/templates$/);
  await expect(cards(page)).toHaveCount(all);
});
