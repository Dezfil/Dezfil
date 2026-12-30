import { test, expect, type Page, type Route } from "@playwright/test";
import { closeAll, invitePerson, runTag } from "./sharing-support";
import { addLayer, createMap, publishMap, routeHouse } from "./support";

/**
 * What a reader is told when a published map itself cannot be read: what
 * happened, and a button that reads it again. The failures are put in the
 * server's place here; what follows a try that helps is the server's own.
 */

const runId = Date.now().toString(36);
const refusal = (status: number, code: string) => (route: Route) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ error: { code, message: "Set DEZFIL_QUERY_MEMORY_MB and restart." } }) });
const FAULT = "Something went wrong on the server. Try again in a moment.";

test.beforeEach(async ({ context }) => { await routeHouse(context, { basemapStyleStub: true }); });

async function drafted(page: Page, name: string): Promise<string> {
  await page.goto("/maps");
  await expect(page.getByRole("heading", { name: "Maps", exact: true })).toBeVisible();
  const mapId = await createMap(page, `${name} ${runId}`);
  await addLayer(page, mapId, "Berths", "SELECT ST_Point(-10 + i, 38) AS geometry FROM range(0, 20) AS r(i)");
  return mapId;
}
const published = async (page: Page, name: string) => publishMap(page, await drafted(page, name));
const shown = (page: Page) => page.locator("[data-published-view]");
const heading = (page: Page) => page.getByRole("heading", { level: 1 });

test("a map that did not load says why, and opens when a try helps", async ({ page }) => {
  const token = await published(page, "Unread");
  const cases: [string, (route: Route) => Promise<void>, string][] = [
    ["a fault", refusal(500, "internal"), FAULT],
    ["a busy server", refusal(503, "ingress_unavailable"), "The server is busy. Try again in a moment."],
    ["a slow server", refusal(504, "query_timeout"), "The server did not answer in time. Try again in a moment."],
    ["no connection", (route) => route.abort("connectionrefused"), "The server can’t be reached. Check your connection, then try again."],
  ];
  const view = (url: URL) => url.pathname === `/api/published/${token}`;
  for (const [what, answer, says] of cases) {
    await page.route(view, answer);
    await page.goto(`/v/${token}`);
    // Without a connection the page asks for ten seconds before it gives up.
    await expect(heading(page), what).toHaveText("This map didn’t load", { timeout: 30_000 });
    await expect(shown(page).getByRole("alert"), what).toContainText(says);
    await expect(shown(page), what).not.toContainText("DEZFIL");
    await page.unroute(view);
  }
  await page.getByRole("button", { name: "Try again" }).press("Enter");
  await expect(page.locator("canvas.maplibregl-canvas")).toBeVisible({ timeout: 30_000 });
  await expect(heading(page)).toHaveText(`Unread ${runId}`);
});

test("the failure fits the smallest frames", async ({ page }) => {
  const token = await published(page, "Small");
  await page.route((url) => url.pathname === `/api/published/${token}`, refusal(500, "internal"));
  for (const size of [{ width: 400, height: 300 }, { width: 358, height: 480 }]) {
    await page.setViewportSize(size);
    await page.goto(`/v/${token}?embed=1`);
    const parts = [heading(page), page.getByText(FAULT), page.getByRole("button", { name: "Try again" })];
    for (const part of parts) await expect(part, `${size.width} × ${size.height}`).toBeInViewport({ ratio: 1 });
  }
});

test("a map whose public access is paused while it is open is the page that a new visitor sees", async ({ page }) => {
  const token = await published(page, "Paused");
  await page.route((url) => url.pathname === `/api/published/${token}`, refusal(503, "public_access_paused"));
  await page.goto(`/v/${token}`);
  await expect(heading(page)).toHaveText("Map unavailable");
  await expect(page.getByText("Try again later.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
});

test("a preview after the sign-in has ended leads to the sign-in page", async ({ browser, page, baseURL }) => {
  // A person of the test's own: ending this sign-in ends nobody else's.
  const guest = await invitePerson(browser, page.request, baseURL!, "Harbor", runTag());
  try {
    await routeHouse(guest.context, { basemapStyleStub: true });
    const theirs = await guest.context.newPage();
    const mapId = await drafted(theirs, "Previewed");
    await theirs.goto(`/maps/${mapId}`);
    await theirs.getByRole("button", { name: "Publish", exact: true }).click();
    // The sign-in ends as the preview asks, before the page hears of it from
    // a question of its own.
    await theirs.route((url) => url.pathname === `/api/maps/${mapId}/preview`, async (route) => {
      expect((await guest.api.post("/api/auth/sign-out")).status()).toBe(200);
      await route.continue();
    });
    await theirs.getByRole("button", { name: "Preview", exact: true }).click();
    await expect(theirs).toHaveURL((url) => url.pathname === "/sign-in");
    await expect(theirs.locator("[data-map-preview]")).toHaveCount(0);
  } finally {
    await closeAll([guest]);
  }
});
