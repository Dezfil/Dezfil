// Small maps on data cards: the choice in Settings › Appearance › Extras, and
// the cards of the Data page under it. One person turns it on beside a Data
// page that is open in another tab of the same browser: its cards follow
// without a load, ask for the pictures of the tables on the screen and of no
// others, and show each once the server has made it, with the ground credited
// at the page's foot. The list view and everybody else's cards are as they
// were. Whoever may read a table is answered about its picture, and nobody
// else, also right after they left the project it was shared in.
//
// The pictures the cards show are stubbed: what a picture looks like needs a
// server with a browser and a basemap, which this gate does not have.
//
// Environment: the documented gate (isolated server, fresh data dir).
// Run with DEZFIL_BASE_URL at the server.
import { test, expect, type Page } from "@playwright/test";
import sharp from "sharp";
import { isAllowedConsoleError } from "./console-allowlist";
import { rootLook, setLook } from "./look-evidence";
import { closeAll, createProject, expectAbsentAlike, invitePerson, runTag, share, type Person } from "./sharing-support";
import { listAnswered, routeHouse, trackConsole } from "./support";

test.use({ viewport: { width: 1180, height: 760 } });

const EXTRAS = "Small maps on data cards";
const green = () => sharp({ create: { width: 544, height: 219, channels: 3, background: "#2f7d5b" } }).webp().toBuffer();

async function upload(person: Person, name: string): Promise<{ id: string; name: string }> {
  const feature = (lng: number) => ({ type: "Feature", properties: { n: lng }, geometry: { type: "Point", coordinates: [lng, 52.5] } });
  const response = await person.api.post("/api/tables", { multipart: { file: {
    name: `${name}.geojson`, mimeType: "application/geo+json",
    buffer: Buffer.from(JSON.stringify({ type: "FeatureCollection", features: [feature(13.3), feature(13.5)] })),
  } } });
  expect(response.status(), await response.text()).toBe(201);
  return response.json();
}

/** Answers the reads of pictures: "making" until `made`, and what was asked for. */
async function stubPictures(page: Page) {
  const asked: { table: string; theme: string | null }[] = [], state = { made: false };
  const body = await green();
  await page.route("**/api/tables/*/picture?*", (route) => {
    const url = new URL(route.request().url());
    asked.push({ table: url.pathname.split("/")[3], theme: url.searchParams.get("theme") });
    return state.made
      ? route.fulfill({ status: 200, contentType: "image/webp", headers: { "cache-control": "private, no-cache" }, body })
      : route.fulfill({ status: 202, json: { state: "making" } });
  });
  return { asked, state };
}
const card = (page: Page, name: string) => page.locator(`[data-table-card="${name}"]`);
const strip = (page: Page, name: string) => card(page, name).locator("[data-table-strip]");
const credit = (page: Page) => page.locator("[data-picture-credit]");

test("the choice reaches an open Data page at once, and its cards bring their maps by themselves", async ({ browser, request, baseURL }) => {
  const people: Person[] = [];
  try {
    const tag = runTag();
    const ada = await invitePerson(browser, request, baseURL!, "Ada", tag);
    const bo = await invitePerson(browser, request, baseURL!, "Bo", tag);
    people.push(ada, bo);
    await routeHouse(ada.context, { basemapStyleStub: true });
    const names = Array.from({ length: 24 }, (_, i) => `harbours_${String(i + 1).padStart(2, "0")}`);
    const ids = new Map<string, string>();
    for (const name of names) ids.set(name, (await upload(ada, name)).id);
    const [last, first] = [names[0], names.at(-1)!]; // The one uploaded last comes first.

    const data = await ada.context.newPage();
    const errors = trackConsole(data);
    const { asked, state } = await stubPictures(data);
    await data.goto("/data");
    await listAnswered(data);

    await test.step("an account that never picked has the cards it had, and nothing is asked", async () => {
      await expect(card(data, first)).toContainText(/2 rows · /);
      await expect(data.locator("[data-table-strip], [data-card-count], [data-picture-credit]")).toHaveCount(0);
      expect(asked).toEqual([]);
    });

    const settings = await ada.context.newPage();
    await settings.goto("/settings/appearance");
    const choice = settings.getByRole("radiogroup", { name: EXTRAS });
    const [off, on] = ["Off", "On"].map((name) => choice.getByRole("radio", { name, exact: true }));
    await expect(off).toBeChecked();
    await expect(choice).toHaveAccessibleDescription("On the Data page: each card shows where the table’s data lies.");
    await data.evaluate(() => { (window as { __same?: boolean }).__same = true; });

    await test.step("on, by keyboard: the drawing stands on top until the picture comes", async () => {
      await off.focus();
      await settings.keyboard.press("ArrowRight");
      await expect(on).toBeChecked();
      await expect(settings.locator("#set-data-cards").getByRole("status")).toHaveText("Saved");
      await data.bringToFront();
      await expect(strip(data, first)).toHaveAttribute("data-table-strip", "drawing");
      await expect(card(data, first).locator("[data-card-count]")).toHaveText(/^2 rows · /);
      await expect.poll(() => asked.map((ask) => ask.table)).toContain(ids.get(first));
      await expect(credit(data)).toHaveCount(0);
      state.made = true;
      await expect(strip(data, first)).toHaveAttribute("data-table-strip", "map");
      await expect(strip(data, first).locator("img[data-loaded]")).toBeVisible();
      await expect(credit(data)).toContainText("Map previews:");
      expect(await data.evaluate(() => (window as { __same?: boolean }).__same)).toBe(true);
    });

    await test.step("a card off the screen asks for nothing until it is scrolled to", async () => {
      expect(asked.map((ask) => ask.table)).not.toContain(ids.get(last));
      await card(data, last).scrollIntoViewIfNeeded();
      await expect(strip(data, last)).toHaveAttribute("data-table-strip", "map");
      await expect(credit(data)).toBeInViewport();
    });

    await test.step("dark mode brings the dark pictures", async () => {
      await data.addInitScript(() => localStorage.setItem("dezfil-theme", "dark"));
      await data.goto("/data");
      await expect(strip(data, first)).toHaveAttribute("data-table-strip", "map");
      expect(asked.at(-1)!.theme).toBe("dark");
    });

    await test.step("on a phone the cards fill the width, and nothing is wider than the screen", async () => {
      await data.setViewportSize({ width: 390, height: 780 });
      await expect(strip(data, first)).toBeVisible();
      const box = (await strip(data, first).boundingBox())!;
      expect(box.width / box.height).toBeCloseTo(720 / 290, 1);
      expect(await data.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      await data.setViewportSize({ width: 1180, height: 760 });
    });

    await test.step("the list view has no pictures and no credit for any", async () => {
      await data.getByRole("button", { name: "List view" }).click();
      await expect(data.locator(`[data-table-row="${first}"]`)).toBeVisible();
      await expect(data.locator("[data-table-strip], [data-picture-credit]")).toHaveCount(0);
    });

    await test.step("it is one person's alone", async () => {
      expect((await (await bo.api.get("/api/settings")).json()).look.dataCards).toBe("drawing");
      const theirs = await bo.context.newPage();
      await theirs.goto("/data");
      expect(await rootLook(theirs)).toEqual({});
    });
    for (const err of errors) expect(isAllowedConsoleError(err.text, err.url), err.text).toBe(true);
  } finally {
    await closeAll(people);
  }
});

test("a table without geometry and one whose picture is not to be had keep the drawing, and no error is shown", async ({ browser, request, baseURL }) => {
  const people: Person[] = [];
  try {
    const ada = await invitePerson(browser, request, baseURL!, "Ada", runTag());
    people.push(ada);
    await routeHouse(ada.context, { basemapStyleStub: true });
    await setLook(ada.api, { dataCards: "map" });
    const plain = await ada.api.post("/api/tables", { multipart: { file: { name: "ledger.csv", mimeType: "text/csv", buffer: Buffer.from("item,amount\nrope,3\n") } } });
    expect(plain.status()).toBe(201);
    await upload(ada, "harbours");
    const page = await ada.context.newPage();
    const asked: string[] = [];
    await page.route("**/api/tables/*/picture?*", (route) => { asked.push(route.request().url()); return route.fulfill({ json: { state: "none" } }); });
    await page.goto("/data");
    await expect(card(page, "ledger").locator("[data-card-count]")).toHaveText(/^1 row · /);
    await expect.poll(() => asked.length).toBe(1);
    for (const name of ["ledger", "harbours"]) {
      await expect(strip(page, name)).toHaveAttribute("data-table-strip", "drawing");
      await expect(strip(page, name).locator("svg")).toBeVisible();
    }
    await expect(credit(page)).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText(/could not|failed|error|no preview/i);
  } finally {
    await closeAll(people);
  }
});

test("the server answers about a picture to whoever may read the table now, and to nobody else", async ({ browser, request, baseURL }) => {
  const people: Person[] = [];
  try {
    const tag = runTag();
    const ada = await invitePerson(browser, request, baseURL!, "Ada", tag);
    const bo = await invitePerson(browser, request, baseURL!, "Bo", tag);
    const cy = await invitePerson(browser, request, baseURL!, "Cy", tag);
    people.push(ada, bo, cy);
    const { id } = await upload(ada, "harbours");
    const project = await createProject(ada, "Harbour study", { addTables: [id] });
    await share(ada, project, bo, "viewer");
    const picture = `/api/tables/${id}/picture?theme=light&width=272`;
    const missing = "/api/tables/00000000-0000-4000-8000-000000000000/picture?theme=light&width=272";
    for (const person of [ada, bo]) expect([200, 202], person.name).toContain((await person.api.get(picture)).status());
    await expectAbsentAlike(cy.api, picture, missing);
    const left = await ada.api.delete(`/api/projects/${project}/people/${bo.sqlName}`);
    expect(left.ok(), await left.text()).toBe(true);
    await expectAbsentAlike(bo.api, picture, missing);
  } finally {
    await closeAll(people);
  }
});
