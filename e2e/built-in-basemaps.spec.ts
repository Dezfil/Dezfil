// Where the built-in basemaps come from, watched in a browser. Each journey
// starts its own servers of this checkout's build, one for each deployment
// it proves, over a scratch data folder: build first, name a scratch folder
// in DEZFIL_DATA_DIR and run
//   npm run e2e:basemaps
// Every request of the browser is recorded, and none leaves the machine: a
// stub host on loopback stands in for an operator's own map server, and the
// default host's name is answered in the browser itself.
import { expect, test, type Browser, type Locator } from "@playwright/test";
import path from "node:path";
import { DEFAULT_HOST, expectAnswer, LAYER_COLOUR, OWNER, publish, scratchFolder, seedMap, seedPeople, signIn, startInstance, type BuiltInstance } from "../test-support/basemap-instance";
import { BUILT_IN_GROUNDS, closedPictureAddress, pictureBasemap, PICTURE_LAND, STUB_CREDIT, type BuiltInName, type PictureBasemapOptions } from "../test-support/picture-basemap";
import { UNUSABLE_BUILT_IN_HOSTS } from "../src/lib/test-support/basemaps";
import { drawArea, drawnIn, expectGround, expectPoints, PREVIEW_SURFACES, seedPreviewData } from "./basemap-surfaces";
import { watched, type Watch } from "./basemap-watch";

const cleanup: (() => Promise<void>)[] = [];
test.afterEach(async () => {
  for (const undo of cleanup.splice(0).reverse()) await undo();
});

async function dataFolder(name: string): Promise<string> {
  const made = await scratchFolder(name);
  cleanup.push(made.remove);
  return path.join(made.folder, "data");
}
async function serve(data: string, environment: Record<string, string> = {}): Promise<BuiltInstance> {
  const server = await startInstance({ data, environment });
  cleanup.push(server.stop);
  return server;
}
async function stubHost(options?: PictureBasemapOptions) {
  const host = await pictureBasemap(options);
  cleanup.push(host.close);
  return { ...host, style: (name: BuiltInName) => `${host.origin}/styles/${name}`, own: `${host.origin}/land.json` };
}

const DEFAULT_DARK = `https://${DEFAULT_HOST}/styles/dark`;
const NAMES = { light: "positron", dark: "dark" } as const;
const THEMES = ["light", "dark"] as const;
/** The plain background a map stands on without a style, in each theme. */
const PLAIN = { light: [233, 236, 239], dark: [11, 14, 20] } as const;

/** The style documents a browser asked a stub host for, in order. */
const stylesAsked = (watch: Watch, host: { origin: string }) =>
  watch.all.filter((url) => url.startsWith(`${host.origin}/`) && /\/styles\/[a-z]+$|\.json$/.test(url) && !url.includes("/sprites/"));

interface Opening { cookie?: string; theme?: "light" | "dark"; frame?: { width: number; height: number }; at: string }
/** A phone, upright and on its side: a published map has a page of its own there. */
const PHONE = { width: 390, height: 844 };
const PHONE_ON_ITS_SIDE = { width: 844, height: 390 };

/** Opens a page whose map is on `style`, and waits until it is drawn. */
async function opens(browser: Browser, instance: BuiltInstance, { at, ...who }: Opening, style: string, ground?: readonly number[]) {
  const opened = await watched(browser, instance, who);
  const asked = opened.page.waitForRequest(style);
  await opened.page.goto(at);
  await asked;
  const map = opened.page.locator(`[data-painted-basemap="${style}"]`).first();
  await expect(map).toHaveAttribute("data-map-idle", "");
  if (ground) await expectGround(map, ground);
  return { ...opened, map };
}

/** Opens a page whose map can have no style, and waits until it has drawn
 * its data on the plain background. */
async function opensPlain(browser: Browser, instance: BuiltInstance, { at, ...who }: Opening) {
  const opened = await watched(browser, instance, who);
  await opened.page.goto(at);
  const map = opened.page.locator("[data-map-idle]").first();
  await expect(map).toBeVisible();
  await expect(map).not.toHaveAttribute("data-painted-basemap");
  await expectGround(map, PLAIN[who.theme ?? "light"]);
  await expect.poll(async () => (await drawnIn(map, LAYER_COLOUR)).pixels, { message: "the map's data is drawn" }).toBeGreaterThan(100);
  return { ...opened, map };
}

const credit = async (lines: Locator) => {
  await expect(lines.getByRole("link", { name: "© OpenMapTiles", exact: true })).toHaveAttribute("href", "https://openmaptiles.org");
  await expect(lines.getByRole("link", { name: "© OpenStreetMap", exact: true })).toHaveAttribute("href", "https://www.openstreetmap.org/copyright");
};

test("with no variable set, a map on Dark loads its style from the default host, for its owner and for a viewer", async ({ browser }) => {
  const instance = await serve(await dataFolder("unset"));
  const people = await seedPeople(instance.base);
  const map = await seedMap(people, "On Dark", { basemap: "dark" });
  for (const person of [people.owner, people.viewer]) {
    const { context, page, watch } = await watched(browser, instance, person);
    const style = page.waitForRequest(DEFAULT_DARK);
    await page.goto(`/maps/${map}`);
    await style;
    await expect(page.locator(`[data-painted-basemap="${DEFAULT_DARK}"]`)).toBeVisible();
    expect(watch.outside()).toEqual([DEFAULT_DARK]);
    await context.close();
  }
  // The server itself asked the default host for nothing.
  expect(instance.names()).not.toContain(DEFAULT_HOST);
});

test("a map's built-in style comes from the operator's host, whatever the choice and whoever opens it", async ({ browser }) => {
  const [data, host] = [await dataFolder("own"), await stubHost()];
  const first = await serve(data, { DEZFIL_BUILT_IN_BASEMAPS_URL: `${host.origin}/` });
  const people = await seedPeople(first.base);
  const at = {
    dark: `/maps/${await seedMap(people, "On Dark", { basemap: "dark" })}`,
    light: `/maps/${await seedMap(people, "On Light", { basemap: "light" })}`,
    streets: `/maps/${await seedMap(people, "On Streets", { basemap: "streets" })}`,
    auto: `/maps/${await seedMap(people, "On Auto", {})}`,
    satellite: `/maps/${await seedMap(people, "On Satellite, with no imagery", { basemap: "satellite" })}`,
  };
  const follows = async (instance: BuiltInstance, opening: Opening, name: BuiltInName) => {
    const opened = await opens(browser, instance, opening, host.style(name), BUILT_IN_GROUNDS[name]);
    expect(stylesAsked(opened.watch, host), opening.at).toEqual([host.style(name)]);
    expect(opened.watch.outside(), opening.at).toEqual([]);
    return opened;
  };

  for (const { cookie } of [people.owner, people.viewer]) {
    await (await follows(first, { cookie, at: at.dark }, "dark")).context.close();
    await (await follows(first, { cookie, at: at.light, theme: "dark" }, "positron")).context.close();
    await (await follows(first, { cookie, at: at.streets }, "liberty")).context.close();
    await (await follows(first, { cookie, at: at.satellite }, "dark")).context.close();
    for (const theme of THEMES) await (await follows(first, { cookie, theme, at: at.auto }, NAMES[theme])).context.close();
  }
  const { cookie } = people.owner;
  await test.step("a template's map, which comes to rest only once its own layers are worked out", async () => {
    for (const theme of THEMES) {
      const { context, page, watch } = await watched(browser, first, { cookie, theme });
      await page.goto("/templates/air-routes");
      const name = NAMES[theme];
      await expect(page.locator(`[data-painted-basemap="${host.style(name)}"]`)).toBeVisible({ timeout: 60_000 });
      await expect.poll(() => watch.all).toEqual(expect.arrayContaining([`${host.origin}/planet/${name}`, `${host.origin}/sprites/${name}/sprite.json`]));
      expect(stylesAsked(watch, host)).toEqual([host.style(name)]);
      expect(watch.outside()).toEqual([]);
      await context.close();
    }
  });

  await test.step("Auto moves with the theme on an open map", async () => {
    const { context, page, watch } = await follows(first, { cookie, theme: "light", at: at.auto }, "positron");
    await page.getByRole("button", { name: "Switch between dark and light theme" }).click();
    await expect(page.locator(`[data-painted-basemap="${host.style("dark")}"]`)).toBeVisible();
    expect(stylesAsked(watch, host)).toEqual([host.style("positron"), host.style("dark")]);
    expect(watch.outside()).toEqual([]);
    await context.close();
  });
  await test.step("the image export's preview, and the credit under the map", async () => {
    const { context, page, watch } = await follows(first, { cookie, at: at.dark }, "dark");
    await credit(page.locator("[data-map-credit]"));
    await page.getByRole("button", { name: "Export", exact: true }).click();
    const asked = page.waitForRequest(host.style("dark"));
    await page.getByRole("menuitem", { name: /Image/ }).first().click();
    await asked;
    const inCard = page.locator(`[data-export-card] [data-painted-basemap="${host.style("dark")}"]`);
    await expect(inCard).toHaveAttribute("data-map-idle", "");
    await expectGround(inCard, BUILT_IN_GROUNDS.dark);
    expect(watch.outside()).toEqual([]);
    await context.close();
  });
  await test.step("the reader's page over the builder, before the map is public", async () => {
    const { context, page, watch } = await follows(first, { cookie, at: at.dark }, "dark");
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    const inPreview = page.locator(`[data-map-preview] [data-painted-basemap="${host.style("dark")}"]`);
    await expect(inPreview).toHaveAttribute("data-map-idle", "");
    await expectGround(inPreview, BUILT_IN_GROUNDS.dark);
    expect(watch.outside()).toEqual([]);
    await context.close();
  });
  await test.step("a style an admin hid, on a map already on it", async () => {
    expectAnswer(await people.api("PATCH", "/api/instance/settings", { body: { "basemaps.dark": false } }), 200, "hide Dark");
    const { context, page } = await follows(first, { cookie, at: at.dark }, "dark");
    await page.getByRole("tab", { name: "Basemap" }).click();
    await expect(page.getByRole("button", { name: "Streets", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Dark", exact: true })).toHaveCount(0);
    await context.close();
    expectAnswer(await people.api("PATCH", "/api/instance/settings", { body: { "basemaps.dark": null } }), 200, "offer Dark again");
  });
  await test.step("Settings names the operator's host", async () => {
    const { context, page } = await watched(browser, first, { cookie });
    const name = new URL(host.origin).host;
    await page.goto("/settings/libraries");
    for (const key of ["dark", "light", "streets"]) await expect(page.locator(`#lib-style-${key}`)).toContainText(`${name} · built in`);
    await expect(page.locator("#card-basemaps")).not.toContainText("OpenFreeMap");
    await page.goto("/settings/system");
    const row = page.getByRole("row").filter({ hasText: "Built-in basemaps host" });
    await expect(row).toContainText(name);
    await expect(row).toContainText("Environment");
    await context.close();
  });
  await test.step("the answers name the operator's host and no other", async () => {
    const config = expectAnswer(await people.api("GET", "/api/config"), 200, "read the configuration") as unknown as { basemapUrl: string; basemaps: { key: string; url: string }[] };
    expect(config.basemapUrl).toBe(host.style("dark"));
    expect(config.basemaps.map(({ key, url }) => [key, url])).toEqual([["dark", host.style("dark")], ["light", host.style("positron")], ["streets", host.style("liberty")]]);
    expect(JSON.stringify(config)).not.toContain(DEFAULT_HOST);
  });
  // The server itself asked the default host for nothing either.
  expect(first.names()).not.toContain(DEFAULT_HOST);

  await first.stop();
  const both = await serve(data, { DEZFIL_BUILT_IN_BASEMAPS_URL: host.origin, DEZFIL_BASEMAP_URL: host.own });
  const again = await signIn(both.base, OWNER);
  await test.step("with an own style as well, Auto and what cannot be drawn keep to it, and an explicit choice to the host", async () => {
    for (const [opening, style, ground] of [
      [{ at: at.auto, theme: "light" }, host.own, PICTURE_LAND],
      [{ at: at.auto, theme: "dark" }, host.own, PICTURE_LAND],
      [{ at: at.satellite }, host.own, PICTURE_LAND],
      [{ at: at.dark }, host.style("dark"), BUILT_IN_GROUNDS.dark],
      [{ at: at.light }, host.style("positron"), BUILT_IN_GROUNDS.positron],
    ] as const) {
      const { context, watch } = await opens(browser, both, { cookie: again.cookie, ...opening }, style, ground);
      expect(stylesAsked(watch, host), opening.at).toEqual([style]);
      expect(watch.outside(), opening.at).toEqual([]);
      await context.close();
    }
  });
});

test("every preview map draws on the operator's host, in both themes, and shows that host's own credit", async ({ browser }) => {
  const [data, host] = [await dataFolder("previews"), await stubHost()];
  const first = await serve(data, { DEZFIL_BUILT_IN_BASEMAPS_URL: host.origin });
  const people = await seedPeople(first.base);
  const seeded = { ...await seedPreviewData(people), map: await seedMap(people, "On Dark", { basemap: "dark" }) };
  const follows = async (instance: BuiltInstance, cookie: string, surface: (typeof PREVIEW_SURFACES)[number], theme: "light" | "dark") => {
    const { context, page, watch } = await watched(browser, instance, { cookie, theme });
    const style = host.style(NAMES[theme]);
    const asked = page.waitForRequest(style);
    const map = await surface.open(page, seeded);
    await asked;
    await expectGround(map, BUILT_IN_GROUNDS[NAMES[theme]]);
    expect(watch.outside()).toEqual([]);
    return { context, page, map };
  };
  for (const surface of PREVIEW_SURFACES) for (const theme of THEMES) {
    await test.step(`${surface.name}, ${theme}`, async () => {
      const { context, page, map } = await follows(first, people.owner.cookie, surface, theme);
      if (!surface.area) await expectPoints(map, BUILT_IN_GROUNDS[NAMES[theme]]);
      if (theme === "light") {
        const line = page.locator(".maplibregl-ctrl-attrib").last();
        await expect(async () => {
          if (!await line.getByText(STUB_CREDIT).isVisible()) await line.locator(".maplibregl-ctrl-attrib-button").click({ timeout: 1_000 });
          await expect(line.getByText(STUB_CREDIT)).toBeVisible({ timeout: 1_000 });
        }).toPass();
        await expect(line).toHaveText(STUB_CREDIT);
      }
      await context.close();
    });
  }
  await first.stop();
  const both = await serve(data, { DEZFIL_BUILT_IN_BASEMAPS_URL: host.origin, DEZFIL_BASEMAP_URL: host.own });
  const { cookie } = await signIn(both.base, OWNER);
  await test.step("an own style beside it changes nothing for them", async () => {
    for (const theme of THEMES) await (await follows(both, cookie, PREVIEW_SURFACES[0], theme)).context.close();
  });
});

test("with an own style alone, every preview map draws on it, and a map on Dark still asks the default host", async ({ browser }) => {
  const host = await stubHost();
  const instance = await serve(await dataFolder("own-style"), { DEZFIL_BASEMAP_URL: host.own });
  const people = await seedPeople(instance.base);
  const seeded = { ...await seedPreviewData(people), map: await seedMap(people, "On Auto", {}) };
  for (const surface of PREVIEW_SURFACES) for (const theme of THEMES) {
    await test.step(`${surface.name}, ${theme}`, async () => {
      const { context, page, watch } = await watched(browser, instance, { ...people.owner, theme });
      const asked = page.waitForRequest(host.own);
      const map = await surface.open(page, seeded);
      await asked;
      await expectGround(map, PICTURE_LAND);
      expect(watch.outside()).toEqual([]);
      await context.close();
    });
  }
  const dark = await seedMap(people, "On Dark", { basemap: "dark" });
  const { watch, context } = await opens(browser, instance, { ...people.owner, at: `/maps/${dark}` }, DEFAULT_DARK);
  expect(watch.outside()).toEqual([DEFAULT_DARK]);
  await context.close();
});

test("a link published before the host was named follows it, as do its embed and its reader's own choice", async ({ browser }) => {
  const [data, host] = [await dataFolder("published"), await stubHost()];
  const before = await serve(data);
  const people = await seedPeople(before.base);
  const [dark, auto, satellite] = [
    await publish(people, await seedMap(people, "Published on Dark", { basemap: "dark" })),
    await publish(people, await seedMap(people, "Published on Auto", {})),
    await publish(people, await seedMap(people, "Published on Satellite, with no imagery", { basemap: "satellite" })),
  ];
  await test.step("before: the default host", async () => {
    const { watch, context } = await opens(browser, before, { at: `/v/${dark}` }, DEFAULT_DARK);
    expect(watch.outside()).toEqual([DEFAULT_DARK]);
    await context.close();
  });
  await before.stop();
  const after = await serve(data, { DEZFIL_BUILT_IN_BASEMAPS_URL: host.origin });
  for (const at of [`/v/${dark}`, `/v/${dark}?embed=1`, `/v/${auto}`, `/v/${auto}?embed=1`, `/v/${satellite}`]) {
    await test.step(`after: ${at.replace(/^\/v\/[^?]+/, "the link")}`, async () => {
      const { context, page, watch } = await opens(browser, after, { at }, host.style("dark"), BUILT_IN_GROUNDS.dark);
      await credit(page.getByRole("contentinfo"));
      expect(stylesAsked(watch, host)).toEqual([host.style("dark")]);
      expect(watch.outside()).toEqual([]);
      await context.close();
    });
  }
  await test.step("after: Light, picked over Auto", async () => {
    const { context, page, watch } = await opens(browser, after, { at: `/v/${auto}` }, host.style("dark"));
    await page.getByRole("button", { name: "Basemap", exact: true }).click();
    await page.getByRole("button", { name: "Light", exact: true }).click();
    await expect(page.locator("[data-published-view]")).toHaveAttribute("data-view-theme", "light");
    await expectGround(page.locator(`[data-painted-basemap="${host.style("positron")}"]`), BUILT_IN_GROUNDS.positron);
    expect(stylesAsked(watch, host)).toEqual([host.style("dark"), host.style("positron")]);
    expect(watch.outside()).toEqual([]);
    await context.close();
  });
  await test.step("after: the reader's own choices", async () => {
    const { context, page, watch } = await opens(browser, after, { at: `/v/${dark}` }, host.style("dark"));
    for (const [choice, name] of [["Light", "positron"], ["Streets", "liberty"], ["Auto", "dark"], ["Light", "positron"], ["Dark", "dark"]] as const) {
      await page.getByRole("button", { name: "Basemap", exact: true }).click();
      await page.getByRole("button", { name: choice, exact: true }).click();
      const map = page.locator(`[data-painted-basemap="${host.style(name)}"]`);
      await expect(map).toHaveAttribute("data-map-idle", "");
      await expectGround(map, BUILT_IN_GROUNDS[name]);
    }
    expect(stylesAsked(watch, host)).toEqual(["dark", "positron", "liberty", "dark", "positron", "dark"].map((name) => host.style(name as BuiltInName)));
    expect(watch.outside()).toEqual([]);
    await context.close();
  });
  await test.step("after: on a phone, upright and on its side, with the reader's own choice", async () => {
    for (const [frame, shape] of [[PHONE, "foot"], [PHONE_ON_ITS_SIDE, "side"]] as const) {
      const { context, page, watch } = await opens(browser, after, { at: `/v/${auto}`, frame }, host.style("dark"), BUILT_IN_GROUNDS.dark);
      await expect(page.locator(`[data-viewer-small="${shape}"]`)).toBeVisible();
      await credit(page.getByRole("contentinfo"));
      await page.getByRole("button", { name: "Basemap", exact: true }).click();
      await page.getByRole("button", { name: "Streets", exact: true }).click();
      await expect(page.locator(`[data-painted-basemap="${host.style("liberty")}"]`)).toHaveAttribute("data-map-idle", "");
      expect(stylesAsked(watch, host)).toEqual([host.style("dark"), host.style("liberty")]);
      expect(watch.outside()).toEqual([]);
      await context.close();
    }
  });
  await test.step("after: the published answers name no other host", async () => {
    for (const token of [dark, auto, satellite]) {
      const answer = await (await fetch(`${after.base}/api/published/${token}`)).text();
      expect(answer).toContain(host.style("dark"));
      expect(answer).not.toContain(DEFAULT_HOST);
    }
  });
});

test("with the host refusing connections, or lacking a style, every map draws its data on the plain background", async ({ browser }) => {
  const [data, refusing, lacking] = [await dataFolder("failing"), await closedPictureAddress(), await stubHost({ missing: ["dark"] })];
  const refused = { origin: new URL(refusing.url).origin };
  const first = await serve(data, { DEZFIL_BUILT_IN_BASEMAPS_URL: refused.origin });
  const people = await seedPeople(first.base);
  const seeded = { ...await seedPreviewData(people), map: await seedMap(people, "On Dark", { basemap: "dark" }) };
  const link = await publish(people, seeded.map);
  const plain = async (instance: BuiltInstance, cookie: string, host: { origin: string }, theme: "light" | "dark") => {
    await test.step("a map on Dark, in the builder, as a link and on a phone", async () => {
      for (const opening of [{ cookie, at: `/maps/${seeded.map}` }, { at: `/v/${link}` }, { at: `/v/${link}`, frame: PHONE }]) {
        const { context, watch } = await opensPlain(browser, instance, { ...opening, theme: "dark" });
        expect(stylesAsked(watch, host)).toEqual([`${host.origin}/styles/dark`]);
        expect(watch.outside()).toEqual([]);
        await context.close();
      }
    });
    for (const surface of PREVIEW_SURFACES) {
      await test.step(`${surface.name}, ${theme}`, async () => {
        const { context, page, watch } = await watched(browser, instance, { cookie, theme });
        const asked = page.waitForRequest(`${host.origin}/styles/${NAMES[theme]}`);
        const map = await surface.open(page, seeded);
        await asked;
        await expectGround(map, PLAIN[theme]);
        if (surface.area) await drawArea(page, map, surface.area);
        else await expectPoints(map, PLAIN[theme]);
        expect(watch.outside()).toEqual([]);
        await context.close();
      });
    }
  };
  await test.step("refusing", () => plain(first, people.owner.cookie, refused, "light"));
  await refusing.assertClosed();
  await first.stop();
  const second = await serve(data, { DEZFIL_BUILT_IN_BASEMAPS_URL: lacking.origin });
  await test.step("lacking Dark", async () => {
    await plain(second, (await signIn(second.base, OWNER)).cookie, lacking, "dark");
  });
});

const [FULLY, ...BRIEFLY] = UNUSABLE_BUILT_IN_HOSTS;

/** What the answers a browser reads say while the value cannot be used:
 * the three styles with no address, no other host, and nothing of it. */
async function expectNoAddress(instance: BuiltInstance, api: Awaited<ReturnType<typeof signIn>>["api"], link: string): Promise<void> {
  const config = expectAnswer(await api("GET", "/api/config"), 200, "read the configuration") as unknown as { basemapUrl: string | null; basemaps: { key: string; url: string | null }[] };
  expect(config.basemaps.map(({ key, url }) => [key, url])).toEqual([["dark", null], ["light", null], ["streets", null]]);
  const settings = expectAnswer(await api("GET", "/api/instance/settings"), 200, "read the settings");
  const published = await (await fetch(`${instance.base}/api/published/${link}`)).text();
  for (const answer of [JSON.stringify(config), published]) {
    expect(answer).not.toContain(DEFAULT_HOST);
    expect(answer).not.toContain("SEEDED");
  }
  expect(JSON.stringify(settings)).not.toContain("SEEDED");
}

test(`with ${FULLY[0]} in the variable, no map falls back to the default host`, async ({ browser }) => {
  const [data, host] = [await dataFolder("unusable"), await stubHost()];
  const first = await serve(data, { DEZFIL_BUILT_IN_BASEMAPS_URL: FULLY[1] });
  const people = await seedPeople(first.base);
  const seeded = { ...await seedPreviewData(people), map: await seedMap(people, "On Dark", { basemap: "dark" }) };
  const auto = await seedMap(people, "On Auto", {});
  const link = await publish(people, seeded.map);
  const { cookie } = people.owner;
  for (const opening of [{ cookie, at: `/maps/${seeded.map}` }, { cookie, at: `/maps/${auto}` }, { cookie: people.viewer.cookie, at: `/maps/${seeded.map}` }, { at: `/v/${link}` }, { at: `/v/${link}`, frame: PHONE }]) {
    const { context, watch } = await opensPlain(browser, first, { ...opening, theme: "dark" });
    expect(watch.outside()).toEqual([]);
    await context.close();
  }
  for (const surface of PREVIEW_SURFACES) for (const theme of THEMES) {
    await test.step(`${surface.name}, ${theme}`, async () => {
      const { context, page, watch } = await watched(browser, first, { cookie, theme });
      const map = await surface.open(page, seeded);
      await expectGround(map, PLAIN[theme]);
      if (surface.area) await drawArea(page, map, surface.area);
      else await expectPoints(map, PLAIN[theme]);
      expect(watch.outside()).toEqual([]);
      await context.close();
    });
  }
  await expectNoAddress(first, people.api, link);
  await test.step("Server settings says so in words", async () => {
    const { context, page } = await watched(browser, first, { cookie });
    await page.goto("/settings/system");
    await expect(page.getByText("Not usable, so the built-in basemaps are not drawn")).toBeVisible();
    await expect(page.locator("body")).not.toContainText("SEEDED");
    await expect(page.locator("body")).not.toContainText(DEFAULT_HOST);
    await context.close();
  });
  await first.stop();
  const both = await serve(data, { DEZFIL_BUILT_IN_BASEMAPS_URL: FULLY[1], DEZFIL_BASEMAP_URL: host.own });
  await test.step("an own style is no stand-in for Dark, and Auto keeps to it", async () => {
    const again = await signIn(both.base, OWNER);
    const dark = await opensPlain(browser, both, { cookie: again.cookie, at: `/maps/${seeded.map}` });
    expect(stylesAsked(dark.watch, host)).toEqual([]);
    expect(dark.watch.outside()).toEqual([]);
    await dark.context.close();
    const pinned = await opens(browser, both, { cookie: again.cookie, at: `/maps/${auto}` }, host.own, PICTURE_LAND);
    expect(pinned.watch.outside()).toEqual([]);
    await pinned.context.close();
  });
});

for (const [what, value] of BRIEFLY) {
  test(`with ${what} in the variable, a map on Dark draws on the plain background and asks no host`, async ({ browser }) => {
    const instance = await serve(await dataFolder("unusable"), { DEZFIL_BUILT_IN_BASEMAPS_URL: value });
    const people = await seedPeople(instance.base);
    const map = await seedMap(people, "On Dark", { basemap: "dark" });
    const { context, watch } = await opensPlain(browser, instance, { ...people.owner, at: `/maps/${map}` });
    expect(watch.outside()).toEqual([]);
    await context.close();
    await expectNoAddress(instance, people.api, await publish(people, map));
  });
}

test("a style from the library and a style of one map load from the addresses they were saved with, the variable set or not", async ({ browser }) => {
  const [data, host, elsewhere] = [await dataFolder("elsewhere"), await stubHost(), await stubHost()];
  const [library, single] = [`${elsewhere.origin}/land.json`, `${elsewhere.origin}/box.json?w=-90&s=-60&e=90&n=60`];
  const first = await serve(data);
  const people = await seedPeople(first.base);
  expectAnswer(await people.api("POST", "/api/instance/basemaps", { body: { name: "Library ground", url: library } }), 201, "add the library style");
  const maps = {
    [library]: await seedMap(people, "On a library style", { customBasemap: { name: "Library ground", url: library } }),
    [single]: await seedMap(people, "On a style of its own", { customBasemap: { name: "Its own ground", url: single } }),
  };
  const kept = async (instance: BuiltInstance, cookie: string) => {
    for (const [style, map] of Object.entries(maps)) {
      const { context, watch } = await opens(browser, instance, { cookie, at: `/maps/${map}` }, style, PICTURE_LAND);
      expect(watch.outside()).toEqual([]);
      expect(watch.all.filter((url) => url.startsWith(host.origin))).toEqual([]);
      await context.close();
    }
  };
  await test.step("unset", () => kept(first, people.owner.cookie));
  await first.stop();
  const second = await serve(data, { DEZFIL_BUILT_IN_BASEMAPS_URL: host.origin });
  await test.step("set", async () => kept(second, (await signIn(second.base, OWNER)).cookie));
});
