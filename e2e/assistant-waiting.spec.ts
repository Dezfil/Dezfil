// An action that waits for a person's yes stands on the map its message was
// sent from, and nowhere else: what the pane, the door's dot and the box show
// on that map, on another map, on SQL and on a workflow; after a reload, in
// another tab, in another browser and for another person; and what a full
// house of requests says. No case trusts the pane for whether an action ran:
// the map is read by the API, on its own.
//
// Environment: the documented suite instance with the scripted provider on
// 3202 and the automatic check off.
import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { assistantProviderFixture, type ScriptedReply } from "./assistant-provider-fixture";
import { readThenWriteBrowserSetup } from "./edit-basis";
import { closeAll, createMapWithLayer, createProject, invitePerson, PASSWORD, runTag, share, type Person } from "./sharing-support";
import { addLayer, createMap, routeHouse, seedCsv } from "./support";
import { api, card, composer, pane, sendAndIdentify, sendButton, stopButton } from "./assistant-turn-support";

const provider = assistantProviderFixture();
test.beforeAll(async () => { await provider.start(); });
test.afterAll(async () => { await provider.stop(); });
const opened: BrowserContext[] = [];
test.beforeEach(async ({ context, page }) => {
  provider.reset();
  await routeHouse(context, { basemapStyleStub: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/maps");
  for (const { runId } of await waitingOf(page)) await api(page, "DELETE", `/api/assistant/runs/${runId}`).catch(() => undefined);
});
test.afterEach(async () => { for (const context of opened.splice(0)) await context.close(); });

interface Listed { id: string; runId: string; tool: string; mapId: string | null; message: string; confirmation: { target: string; button: string } }
const waitingOf = async (page: Page) => (await api(page, "GET", "/api/assistant/pending") as unknown as { pending: Listed[] }).pending;
const doorOf = (page: Page) => page.locator("[data-assistant-door]");
const dotted = (page: Page) => page.locator("[data-assistant-door][data-waiting]");
const note = (page: Page, words: string) => pane(page).getByText(words, { exact: true });
const press = (page: Page, word: string) => card(page).getByRole("button", { name: word, exact: true }).click();
const published = async (page: Page, mapId: string) => (await api(page, "GET", `/api/maps/${mapId}`)).publishToken !== null;
const publish = (id: string): ScriptedReply => ({ text: "It needs your yes.", calls: [{ name: "publish_map", args: { id } }] });
const LOST = "The server no longer holds this request. The action it last asked about was not done, unless you confirmed it in another tab.";

interface Place { id: string; name: string; layerId: string }
/** Maps with names of their own, so that a question about one needs no id. */
async function places(page: Page, ...called: string[]): Promise<Place[]> {
  const tag = runTag();
  const { name: table } = await seedCsv(page, `asst_wait_${tag}`, "name,lon,lat\nalpha,13.4,52.5\nbeta,13.5,52.6\n");
  const made: Place[] = [];
  for (const word of called) {
    const name = `${word} ${tag}`, id = await createMap(page, name);
    made.push({ id, name, layerId: await addLayer(page, id, "Roads", `SELECT * FROM ${table}`) });
  }
  return made;
}
async function openPane(page: Page) {
  if ((await pane(page).getAttribute("data-open")) !== "true") await doorOf(page).click();
  await expect(pane(page)).toHaveAttribute("data-open", "true");
}
/** A full load: the finished turns, which only this tab's memory holds, are gone. */
async function load(page: Page, { id }: Place, query = "") {
  await page.goto(`/maps/${id}${query}`);
  await page.waitForSelector("[data-map-layer]");
  await openPane(page);
}
const rail = (page: Page) => page.getByRole("navigation", { name: "Product navigation" });
/** Through the rail, in the tab: the finished turns come along. */
async function travel(page: Page, { id, name }: Place) {
  await rail(page).getByRole("link", { name: "Maps", exact: true }).click();
  await page.getByRole("link", { name }).first().click();
  await page.waitForURL(`**/maps/${id}`);
  await page.waitForSelector("[data-map-layer]");
  await openPane(page);
}
async function say(page: Page, message: string, reply: string) {
  provider.replies.push({ text: reply });
  await sendAndIdentify(page, message);
  await expect(note(page, reply)).toBeVisible();
}
/** Ask in the pane for something that needs a yes. */
async function ask(page: Page, message: string, reply: ScriptedReply): Promise<Listed> {
  provider.replies.push(reply);
  const run = await sendAndIdentify(page, message);
  await expect(card(page)).toBeVisible();
  return (await waitingOf(page)).find((action) => action.runId === run)!;
}
/** The same from outside the pane, as another tab or a program would. */
async function park(page: Page, message: string, reply: ScriptedReply, mapId: string | null): Promise<string> {
  provider.replies.push(reply);
  const run = (await api(page, "POST", "/api/assistant/runs")).id as string;
  await page.evaluate(async (body) => {
    const answer = await fetch("/api/assistant/messages", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!answer.ok) throw new Error(await answer.text());
    await answer.text();
  }, { runId: run, message, ...(mapId === null ? {} : { context: { page: "builder", mapId, selectedLayerId: null, appearance: "light" } }) });
  return run;
}
/** The window gets the focus back. Every page here counts as focused, so the
 * browser itself never says so. */
const refocus = (page: Page) => page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
/** The same person in another browser. */
async function elsewhere(browser: Browser, baseURL: string): Promise<Page> {
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 }, storageState: ".claude/browser-auth.json", extraHTTPHeaders: { origin: new URL(baseURL).origin } });
  opened.push(context);
  await routeHouse(context, { basemapStyleStub: true });
  return context.newPage();
}
/** No card, no way to one, no dot and no message of the turn that waits, and
 * a box that takes a message. */
async function nothing(page: Page, message: string) {
  await expect(composer(page)).toBeEnabled();
  await expect(composer(page)).toHaveAttribute("placeholder", "Ask the assistant…");
  await expect(card(page)).toHaveCount(0);
  await expect(dotted(page)).toHaveCount(0);
  await expect(note(page, message)).toHaveCount(0);
  await expect(pane(page).getByRole("button", { name: /recover|check request/i })).toHaveCount(0);
}
async function settledInto(page: Page, words: RegExp | string) {
  await expect(card(page)).toHaveCount(0);
  await expect(pane(page).locator("[data-turn]").getByText(words)).toBeVisible();
  await expect(dotted(page)).toHaveCount(0);
  await expect(composer(page)).toBeEnabled();
}

test("elsewhere it is not there and nothing is held up; on its map it is back by itself, after a reload and in another browser, and its yes runs it once", async ({ page, browser, baseURL }) => {
  const [here, there] = await places(page, "Collisions", "Harbours");
  const { id: recipeId } = (await api(page, "POST", "/api/recipes", { name: `Tidy up ${here.name}` })).recipe as { id: string };
  await load(page, here, `?layer=${here.layerId}`);
  await say(page, "What is on this map?", "Two points.");
  const ours = await ask(page, "Publish this map", publish(here.id));
  expect(ours).toMatchObject({ mapId: here.id, message: "Publish this map" });
  await expect(card(page).locator("strong")).toHaveText(`Publish ${here.name}?`);
  // Last in its turn: the sentence that explains it stands above it.
  expect(await card(page).evaluate((el) => el.parentElement!.lastElementChild === el)).toBe(true);
  // Another map, SQL and a workflow: the finished turn came along, this one
  // did not, and a message sent there gets its reply.
  const visits: [string, () => Promise<unknown>][] = [
    ["the other map", () => travel(page, there)],
    ["SQL", async () => { await page.getByRole("link", { name: "SQL", exact: true }).click(); await expect(page.getByLabel("SQL editor")).toBeVisible(); await openPane(page); }],
    ["a workflow", async () => { await page.getByRole("link", { name: "Workflows", exact: true }).click(); await page.getByRole("link", { name: `Tidy up ${here.name}` }).first().click(); await page.waitForURL(`**/workflows/${recipeId}`); await openPane(page); }],
  ];
  for (const [where, go] of visits) await test.step(where, async () => {
    await go();
    await expect(note(page, "Two points.")).toBeVisible();
    await nothing(page, "Publish this map");
    await say(page, `Asked on ${where}`, `Answered on ${where}.`);
    expect((await waitingOf(page)).map(({ id }) => id)).toEqual([ours.id]);
  });
  // A reload there ends the finished turns, and brings nothing of this one.
  await load(page, there);
  await nothing(page, "Publish this map");
  await expect(pane(page).locator("[data-turn]")).toHaveCount(0);
  // The layer that was selected when it was asked is gone by now.
  await readThenWriteBrowserSetup(page, `/api/layers/${here.layerId}`, () => ({ method: "DELETE", path: `/api/layers/${here.layerId}` }));
  // Its own map: closed as always, with the dot, and then message and card.
  await page.goto(`/maps/${here.id}`);
  await expect(dotted(page)).toBeVisible();
  await expect(pane(page)).toHaveAttribute("data-open", "false");
  await openPane(page);
  await expect(card(page)).toBeVisible();
  await expect(note(page, "Publish this map")).toBeVisible();
  await page.reload();
  await openPane(page);
  await expect(card(page)).toBeVisible();
  const other = await elsewhere(browser, baseURL!);
  await other.goto(`/maps/${here.id}`);
  await openPane(other);
  await expect(card(other)).toBeVisible();
  await expect(note(other, "Publish this map")).toBeVisible();
  expect(await published(page, here.id)).toBe(false);
  provider.replies.push({ text: "It is public." });
  const asked = provider.captures.length;
  await press(page, "Publish map");
  await settledInto(page, /It is public\.$/);
  expect(await published(page, here.id)).toBe(true);
  expect(provider.captures).toHaveLength(asked + 1);
  // Ended, it is the last turn, and it follows like the others.
  await travel(page, there);
  await expect(pane(page).locator("[data-turn]").last()).toContainText("It is public.");
});

test("a no leaves it undone and the reply follows; until then the box says what is waited for", async ({ page }) => {
  const [here] = await places(page, "Ferries");
  await load(page, here);
  await ask(page, "Publish this map", publish(here.id));
  await expect(composer(page)).toBeDisabled();
  await expect(composer(page)).toHaveAttribute("placeholder", "Waiting for you…");
  await expect(stopButton(page)).toBeVisible();
  provider.replies.push({ chunks: ["Left ", "as it is."], hold: { chunks: true } });
  await press(page, "Cancel");
  await provider.reached("1:chunk:0");
  await expect(composer(page)).toHaveAttribute("placeholder", "Working…");
  provider.release("1:chunk:0");
  await settledInto(page, /Left as it is\.$/);
  await expect(composer(page)).toHaveAttribute("placeholder", "Ask the assistant…");
  expect(await published(page, here.id)).toBe(false);
  // Stop: not done, and the next message gets its reply.
  await ask(page, "Publish it after all", publish(here.id));
  await stopButton(page).click();
  await expect(card(page)).toHaveCount(0);
  await say(page, "Never mind", "Fine.");
  expect(await published(page, here.id)).toBe(false);
  expect(await waitingOf(page)).toEqual([]);
});

test("asked on one map about another, it waits where it was asked, and says which", async ({ page }) => {
  const [here, there] = await places(page, "Tram lines", "Old routes");
  await load(page, here);
  await ask(page, "Delete the other map", { calls: [{ name: "delete_map", args: { id: there.id } }] });
  await expect(card(page).locator("strong")).toHaveText(`Delete ${there.name}?`);
  await expect(card(page).getByRole("button")).toHaveText(["Delete map", "Cancel"]);
  await expect(dotted(page)).toBeVisible();
  await travel(page, there);
  await nothing(page, "Delete the other map");
  await travel(page, here);
  provider.replies.push({ text: "Kept." });
  await press(page, "Cancel");
  await settledInto(page, /Kept\.$/);
  // A layer of another map says of which.
  await ask(page, "Delete the roads there", { calls: [{ name: "delete_layer", args: { id: there.layerId } }] });
  await expect(card(page).locator("strong")).toHaveText(`Delete Roads in ${there.name}?`);
  await stopButton(page).click();
  // Two of one name, and the id is back.
  const twin = await createMap(page, there.name);
  await ask(page, "Delete the other map", { calls: [{ name: "delete_map", args: { id: twin } }] });
  await expect(card(page).locator("strong")).toHaveText(`Delete ${there.name} (${twin})?`);
  await stopButton(page).click();
  await expect(card(page)).toHaveCount(0);
});

test("renamed while it waited, it runs nothing and says so", async ({ page }) => {
  const [here] = await places(page, "Roads");
  await load(page, here);
  await ask(page, "Publish this map", publish(here.id));
  await readThenWriteBrowserSetup(page, `/api/maps/${here.id}`, () => ({ method: "PATCH", path: `/api/maps/${here.id}`, body: { name: "Something else" } }));
  await press(page, "Publish map");
  await settledInto(page, "Confirmed by you, but the request stopped before it ran, so this was not done.");
  await expect(note(page, `“${here.name}” was renamed after this was asked, so nothing ran. Send a new message.`)).toBeVisible();
  expect(await published(page, here.id)).toBe(false);
  await say(page, "I see", "Good.");
});

test("nothing but the press on its card runs it: not Enter, not Stop, not a reload, not a message elsewhere", async ({ page }) => {
  const [here, there] = await places(page, "Wells", "Springs");
  await load(page, here);
  await ask(page, "Publish this map", publish(here.id));
  // The focus is where the sending left it, and Enter goes there.
  await page.keyboard.press("Enter");
  await expect(card(page)).toHaveCount(0);
  expect(await published(page, here.id)).toBe(false);
  await ask(page, "Publish it, I said", publish(here.id));
  await page.reload();
  await openPane(page);
  await expect(card(page)).toBeVisible();
  expect(await published(page, here.id)).toBe(false);
  await travel(page, there);
  await say(page, "yes", "Yes to what?");
  expect(await published(page, here.id)).toBe(false);
  expect(await waitingOf(page)).toHaveLength(1);
});

test("a card that another tab brought waits until the person has stopped writing, and leaves them their words", async ({ page }) => {
  const [here] = await places(page, "Allotments");
  await load(page, here);
  await composer(page).click();
  await page.keyboard.type("Colour them by");
  await expect(composer(page)).toHaveValue("Colour them by");
  await park(page, "Publish this map", publish(here.id), here.id);
  await refocus(page);
  await expect(dotted(page)).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  await expect(composer(page)).toBeFocused();
  await page.keyboard.type(" age");
  await expect(composer(page)).toHaveValue("Colour them by age");
  await expect(card(page)).toHaveCount(0);
  // Send is part of the writing: it stays Send for whoever goes there.
  await sendButton(page).focus();
  await page.waitForTimeout(900);
  await expect(card(page)).toHaveCount(0);
  await doorOf(page).focus();
  await expect(card(page)).toBeVisible();
  await expect(composer(page)).toHaveValue("");
  await stopButton(page).click();
  await expect(composer(page)).toHaveValue("Colour them by age");
});

test("the broom on another page leaves it alone", async ({ page }) => {
  const [here, there] = await places(page, "Mills", "Weirs");
  await load(page, here);
  await say(page, "Hello", "Hello yourself.");
  await ask(page, "Publish this map", publish(here.id));
  await travel(page, there);
  await pane(page).getByRole("button", { name: "Clear conversation", exact: true }).click();
  await expect(pane(page).locator("[data-turn]")).toHaveCount(0);
  await travel(page, here);
  await expect(card(page)).toBeVisible();
  await expect(note(page, "Publish this map")).toBeVisible();
  await expect(note(page, "Hello yourself.")).toHaveCount(0);
});

test("several on one map come one at a time, the oldest first, and the dot stays until the last", async ({ page }) => {
  const [here, one, two] = await places(page, "Depots", "First yard", "Second yard");
  await page.goto("/maps");
  await park(page, "Publish the first", publish(one.id), here.id);
  await park(page, "Publish the second", publish(two.id), here.id);
  await load(page, here);
  await expect(card(page)).toHaveCount(1);
  await expect(card(page).locator("strong")).toHaveText(`Publish ${one.name}?`);
  provider.replies.push({ text: "The first is public." });
  await press(page, "Publish map");
  await expect(card(page).locator("strong")).toHaveText(`Publish ${two.name}?`);
  await expect(dotted(page)).toBeVisible();
  await expect(pane(page).getByText(/The first is public\.$/)).toBeVisible();
  await stopButton(page).click();
  await expect(card(page)).toHaveCount(0);
  await expect(dotted(page)).toHaveCount(0);
  expect([await published(page, one.id), await published(page, two.id)]).toEqual([true, false]);
});

test("two tabs: the first answer decides, and the other tab says so", async ({ page, context }) => {
  const [here] = await places(page, "Bridges");
  const other = await context.newPage();
  await other.setViewportSize({ width: 1440, height: 900 });
  const both = async (message: string) => {
    await load(page, here);
    await ask(page, message, publish(here.id));
    await load(other, here);
    await expect(card(other)).toBeVisible();
  };
  await test.step("answered in one, the other shows the finished turn with the focus", async () => {
    await both("Publish this map");
    provider.replies.push({ text: "It is public." });
    await press(page, "Publish map");
    await settledInto(page, /It is public\.$/);
    await expect(card(other)).toBeVisible();
    await refocus(other);
    await settledInto(other, /It is public\.$/);
    await expect(note(other, "Publish this map")).toBeVisible();
  });
  await test.step("answered there: a press runs nothing more, and the sentence stays", async () => {
    await both("Publish it again");
    provider.replies.push({ text: "Left as it was." });
    await press(page, "Cancel");
    await settledInto(page, /Left as it was\.$/);
    const calls = provider.captures.length;
    await press(other, "Publish map");
    await expect(note(other, "This action was already answered. It will not run again.")).toBeVisible();
    await settledInto(other, /Left as it was\.$/);
    await expect(note(other, "This action was already answered. It will not run again.")).toBeVisible();
    expect(provider.captures).toHaveLength(calls);
  });
  await test.step("stopped there", async () => {
    await both("And once more");
    await stopButton(page).click();
    await expect(card(page)).toHaveCount(0);
    await press(other, "Publish map");
    await expect(note(other, "This request was stopped, so the action was not done.")).toBeVisible();
    await expect(card(other)).toHaveCount(0);
    await expect(composer(other)).toBeEnabled();
    await expect(note(other, "This request was stopped, so the action was not done.")).toBeVisible();
  });
});

test("a second press meant for the card before it approves nothing, and one meant for Stop sends no hidden draft", async ({ page }) => {
  const [here, one, two] = await places(page, "Quays", "East quay", "West quay");
  await load(page, here);
  await ask(page, "Publish both", publish(one.id));
  provider.replies.push(publish(two.id));
  // The page itself presses, so that no slow machine spares it the second one:
  // again and again as soon as the next card stands, for less than half a second.
  const pressing = page.evaluate((title) => new Promise<number>((done) => {
    let since = 0, pressed = 0;
    const timer = setInterval(() => {
      const next = document.querySelector("[data-confirmation]");
      if (!next?.textContent?.includes(title)) return;
      since ||= performance.now();
      if (performance.now() - since > 350) { clearInterval(timer); done(pressed); return; }
      for (const button of next.querySelectorAll("button")) button.click();
      pressed += 1;
    }, 20);
  }), `Publish ${two.name}?`);
  await press(page, "Publish map");
  expect(await pressing, "presses on the next card").toBeGreaterThan(3);
  await expect(card(page).locator("strong")).toHaveText(`Publish ${two.name}?`);
  expect([await published(page, one.id), await published(page, two.id)]).toEqual([true, false]);
  await page.waitForTimeout(500);
  provider.replies.push({ text: "Both are public." });
  await press(page, "Publish map");
  await settledInto(page, /Both are public\.$/);
  expect(await published(page, two.id)).toBe(true);

  // A draft from another map stands hidden while the card waits.
  await travel(page, one);
  await composer(page).fill("Not finished with this yet");
  await composer(page).blur();
  await park(page, "Unpublish it", { calls: [{ name: "unpublish_map", args: { id: one.id } }] }, here.id);
  await travel(page, here);
  await expect(card(page)).toBeVisible();
  await expect(composer(page)).toHaveValue("");
  const calls = provider.captures.length;
  const again = page.evaluate(() => new Promise<number>((done) => {
    let since = 0, pressed = 0;
    const timer = setInterval(() => {
      const slot = document.querySelector<HTMLButtonElement>("[data-slot-control='send']");
      if (!slot) return;
      since ||= performance.now();
      if (performance.now() - since > 350) { clearInterval(timer); done(pressed); return; }
      slot.click();
      pressed += 1;
    }, 20);
  }));
  await stopButton(page).click();
  expect(await again, "presses on Send").toBeGreaterThan(3);
  await expect(composer(page)).toHaveValue("Not finished with this yet");
  await page.waitForTimeout(300);
  expect(provider.captures).toHaveLength(calls);
  provider.replies.push({ text: "Read it." });
  await sendButton(page).click();
  await expect(note(page, "Read it.")).toBeVisible();
});

test("with its map deleted no page shows it, and what it would have changed stays", async ({ page }) => {
  const [here, there, about] = await places(page, "Quarries", "Pits", "Kilns");
  await load(page, here);
  const ours = await ask(page, "Publish the kilns", publish(about.id));
  await load(page, there);
  await readThenWriteBrowserSetup(page, `/api/maps/${here.id}`, () => ({ method: "DELETE", path: `/api/maps/${here.id}` }));
  for (const place of [there, about]) { await load(page, place); await nothing(page, "Publish the kilns"); }
  expect((await waitingOf(page)).map(({ id }) => id)).toEqual([ours.id]);
  expect(await published(page, about.id)).toBe(false);
  await api(page, "DELETE", `/api/assistant/runs/${ours.runId}`);
});

test("no room for another request: every waiting action with its way there and its Cancel; without one, the wait", async ({ page }) => {
  const [first, second, gone, here] = await places(page, "Orchards", "Vineyards", "Meadows", "Gardens");
  await page.goto("/maps");
  await park(page, "One", publish(first.id), first.id);
  await park(page, "Two", publish(second.id), second.id);
  await park(page, "Three", publish(first.id), gone.id);
  await park(page, "Four", publish(second.id), null);
  await readThenWriteBrowserSetup(page, `/api/maps/${gone.id}`, () => ({ method: "DELETE", path: `/api/maps/${gone.id}` }));
  await load(page, here);
  const FULL = "You have four requests open, the most one person may.";
  const rows = pane(page).locator("[data-waiting-row]");
  const refused = async () => { await composer(page).fill("What is on this map?"); await sendButton(page).click(); };
  await refused();
  await expect(note(page, `${FULL} Answer or cancel a waiting action, then send again.`)).toBeVisible();
  await expect(rows).toHaveCount(4);
  await expect(rows.filter({ hasText: `Publish ${first.name}?` })).toHaveCount(2);
  // Only the request made without a map has no way to one.
  await expect(rows.getByRole("link", { name: "Open map", exact: true })).toHaveCount(3);
  await expect(rows.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(4);
  await expect(dotted(page)).toHaveCount(0);
  await test.step("a Cancel that fails says so and keeps its row", async () => {
    await page.route("**/api/assistant/runs/*", (route) => route.request().method() === "DELETE" ? route.abort() : route.fallback());
    await rows.last().getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(rows.last().getByText("Couldn't cancel it. Try again.", { exact: true })).toBeVisible();
    await expect(rows).toHaveCount(4);
    await page.unroute("**/api/assistant/runs/*");
  });
  await rows.last().getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(rows).toHaveCount(3);
  // The refused message is back in the box and fits this time.
  await expect(composer(page)).toHaveValue("What is on this map?");
  // For half a second after Stop, Send takes the same words for a second press.
  await page.waitForTimeout(500);
  provider.replies.push({ text: "Two points." });
  await sendButton(page).click();
  await expect(note(page, "Two points.")).toBeVisible();
  await expect(rows).toHaveCount(0);
  await park(page, "Four again", publish(second.id), null);
  await refused();
  await expect(rows).toHaveCount(4);
  await rows.filter({ hasText: `Publish ${second.name}?` }).first().getByRole("link", { name: "Open map", exact: true }).click();
  await page.waitForURL(`**/maps/${second.id}`);
  await expect(dotted(page)).toBeVisible();
  await openPane(page);
  await expect(card(page).locator("strong")).toHaveText(`Publish ${second.name}?`);
  expect([await published(page, first.id), await published(page, second.id)]).toEqual([false, false]);
  for (const { runId } of await waitingOf(page)) await api(page, "DELETE", `/api/assistant/runs/${runId}`);

  await test.step("four that run and none that waits", async () => {
    await load(page, here);
    const base = provider.captures.length;
    const running: string[] = [];
    for (let i = 0; i < 4; i++) {
      provider.replies.push({ text: "Done.", hold: { first: true } });
      const run = (await api(page, "POST", "/api/assistant/runs")).id as string;
      await page.evaluate((body) => { void fetch("/api/assistant/messages", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.text()); }, { runId: run, message: `Take your time ${i}` });
      await provider.reached(`${base + i}:first` as const);
      running.push(run);
    }
    await refused();
    await expect(note(page, `${FULL} Wait for one to finish, then send again.`)).toBeVisible();
    await expect(rows).toHaveCount(0);
    for (let i = 0; i < 4; i++) provider.release(`${base + i}:first` as const);
    for (const run of running) await expect.poll(async () => (await api(page, "GET", `/api/assistant/runs/${run}`)).state).toBe("completed");
  });
});

test("a server that no longer knows it: the tab keeps the turn and says so, with no card, no dot and a free box", async ({ page }) => {
  const [here] = await places(page, "Lighthouses");
  await load(page, here);
  const ours = await ask(page, "Publish this map", publish(here.id));
  // What a restarted server answers, for this one request.
  await page.route("**/api/assistant/pending", (route) => route.fulfill({ json: { pending: [] } }));
  await page.route(`**/api/assistant/runs/${ours.runId}`, (route) => route.fulfill({ status: 404, json: { error: { code: "assistant_run_unavailable", message: "Unknown." } } }));
  await refocus(page);
  await settledInto(page, LOST);
  await expect(note(page, "Publish this map")).toBeVisible();
  // The tab knows it after a reload as well.
  await page.unrouteAll();
  await api(page, "DELETE", `/api/assistant/runs/${ours.runId}`);
  expect(await published(page, here.id)).toBe(false);
});

test("what waits can't be read: the opening says so without a dot, a later read leaves what stands", async ({ page }) => {
  const [here] = await places(page, "Canals");
  await load(page, here);
  await ask(page, "Publish this map", publish(here.id));
  await page.route("**/api/assistant/pending", (route) => route.abort());
  await refocus(page);
  await page.waitForTimeout(400);
  await expect(card(page)).toBeVisible();
  await expect(dotted(page)).toBeVisible();
  await page.goto(`/maps/${here.id}`);
  await openPane(page);
  await expect(note(page, "Waiting actions couldn't be read. Reload this page to check them.")).toBeVisible();
  await expect(dotted(page)).toHaveCount(0);
});

test("another member of the project sees none of it, can't answer it, and finds nothing after signing in to the same tab", async ({ page, browser, baseURL }) => {
  const tag = runTag();
  const people: Person[] = [];
  try {
    for (const first of ["Asking", "Beside"]) people.push(await invitePerson(browser, page.request, baseURL!, first, tag));
    const [asking, beside] = people;
    const map = await createMapWithLayer(asking, `Shared ${tag}`, [{ name: "Roads", sql: "SELECT 1 AS n, ST_Point(13.4, 52.5) AS geometry" }]);
    await share(asking, await createProject(asking, `Members ${tag}`, { addMaps: [map.id] }), beside, "editor");
    const here = { id: map.id, name: `Shared ${tag}`, layerId: map.layers[0] };
    const tabs: Page[] = [];
    for (const person of people) {
      await routeHouse(person.context, { basemapStyleStub: true });
      const tab = await person.context.newPage();
      await tab.setViewportSize({ width: 1440, height: 900 });
      tabs.push(tab);
    }
    const [mine, theirs] = tabs;
    await load(mine, here);
    const ours = await ask(mine, "Publish this map", publish(here.id));
    await load(theirs, here);
    await nothing(theirs, "Publish this map");
    const answer = await beside.api.post("/api/assistant/messages", { data: { resolution: { pending: ours.id, approved: true } } });
    expect(answer.status()).toBe(404);
    expect(await published(mine, here.id)).toBe(false);
    expect(await waitingOf(mine)).toHaveLength(1);
    // The same tab, somebody else.
    // Sign out stands behind the picture until the rail's end has the focus.
    await rail(mine).getByRole("button", { name: "Sign out", exact: true }).focus();
    await mine.keyboard.press("Enter");
    await expect(mine).toHaveURL(/\/sign-in/);
    await mine.getByLabel("Email", { exact: true }).fill(beside.email);
    await mine.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await mine.getByRole("button", { name: "Sign in", exact: true }).click();
    await mine.waitForURL((url) => !url.pathname.startsWith("/sign-in"));
    await load(mine, here);
    await nothing(mine, "Publish this map");
    expect(await mine.evaluate(() => Object.entries(sessionStorage).filter(([, value]) => value.includes("Publish this map")))).toEqual([]);
  } finally { await closeAll(people); }
});

/** Where the dot is drawn, and in which colour, beside the sparkle's own box. */
const drawn = (page: Page) => doorOf(page).evaluate((door) => {
  const dot = getComputedStyle(door, "::after"), box = door.getBoundingClientRect(), icon = door.querySelector("svg")!.getBoundingClientRect();
  const border = { left: parseFloat(getComputedStyle(door).borderLeftWidth), top: parseFloat(getComputedStyle(door).borderTopWidth) };
  const probe = document.createElement("i"); probe.style.color = "var(--health-ok)"; door.ownerDocument.body.append(probe);
  const green = getComputedStyle(probe).color; probe.remove();
  const size = parseFloat(dot.width);
  return {
    size, green: dot.backgroundColor === green,
    right: Math.round(box.left + border.left + parseFloat(dot.left) + size / 2 - icon.right),
    up: Math.round(box.top + border.top + parseFloat(dot.top) + size / 2 - icon.top),
  };
});
const PHONE = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
for (const theme of ["light", "dark"] as const) for (const [width, height] of [[1440, 900], [1000, 800], [390, 844]] as const)
  test.describe(`the dot at ${width}px, ${theme}`, () => {
    test.use(width < 600 ? PHONE : {});
    test("stands on the assistant's button while the pane is closed and open, is named, and goes with the answer", async ({ page }) => {
      await page.addInitScript((value) => { localStorage.setItem("dezfil-theme", value); }, theme);
      await page.setViewportSize({ width, height });
      const [here] = await places(page, "Signals");
      await page.goto("/maps");
      const run = await park(page, "Publish this map", publish(here.id), here.id);
      await page.goto(`/maps/${here.id}`);
      expect(await page.evaluate(() => document.documentElement.dataset.theme ?? "light")).toBe(theme);
      const door = (word: string) => page.getByRole("button", { name: `${word} assistant, an action is waiting`, exact: true });
      await expect(door("Open")).toBeVisible();
      const dot = await drawn(page);
      expect(dot).toMatchObject({ size: 6, green: true });
      expect(Math.abs(dot.right), "beside the sparkle's right edge").toBeLessThanOrEqual(4);
      expect(Math.abs(dot.up), "at the sparkle's top").toBeLessThanOrEqual(4);
      await door("Open").click();
      await expect(card(page)).toBeVisible();
      await expect(doorOf(page)).toHaveAttribute("data-waiting", "true");
      if (width >= 600) await expect(door("Close")).toBeVisible();
      await stopButton(page).click();
      await expect(card(page)).toHaveCount(0);
      await expect(dotted(page)).toHaveCount(0);
      await expect.poll(() => doorOf(page).getAttribute("aria-label")).toMatch(/^(Open|Close) assistant$/);
      expect(await api(page, "GET", `/api/assistant/runs/${run}`)).toMatchObject({ state: "interrupted", confirmations: [{ decision: "superseded" }] });
    });
  });

/** What shows of the card inside the conversation's own box, and where the
 * phone's sheet rests. */
const shows = (page: Page) => card(page).evaluate((waiting) => {
  const box = waiting.closest("[data-transcript]")!.getBoundingClientRect(), [title, sentence] = waiting.querySelectorAll("p");
  const lines = (words: Element) => { const range = document.createRange(); range.selectNodeContents(words); return [...range.getClientRects()]; };
  const inside = ({ top, bottom }: DOMRect) => top >= box.top - 0.5 && bottom <= box.bottom + 0.5;
  return {
    firstLine: inside(lines(title)[0]), title: lines(title).every(inside), sentence: lines(sentence).every(inside),
    buttons: [...waiting.querySelectorAll("button")].every((button) => inside(button.getBoundingClientRect())), stop: document.body.dataset.builderSheet,
  };
});
const WHOLE = { firstLine: true, title: true, sentence: true, buttons: true };
test.describe("on a small phone", () => {
  test.use(PHONE);
  for (const [width, height] of [[360, 640], [375, 667], [390, 780]] as const) for (const [length, name] of [
    ["a short", "Cranes"], ["a long", "Collisions per 100,000 residents by neighbourhood, weekday evenings in the winter months"],
  ] as const) test(`at ${width} × ${height} a card with ${length} name shows whole, and from its first line where the sheet leaves too little room`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const [here] = await places(page, name);
    await page.goto("/maps");
    await park(page, "Publish this map", publish(here.id), here.id);
    await load(page, here);
    await expect.poll(() => shows(page)).toEqual({ ...WHOLE, stop: "2" });
    // Pulled down by hand, to the middle.
    const handle = page.locator("[data-builder-pane]").getByRole("button", { name: /^Show (more|less)$/ });
    await handle.click();
    await handle.click();
    await expect.poll(() => shows(page)).toMatchObject({ firstLine: true, buttons: false, stop: "1" });
    // On its side the sheet is as low as the screen.
    await page.setViewportSize({ width: height, height: width });
    await expect.poll(async () => (await shows(page)).firstLine).toBe(true);
    await page.setViewportSize({ width, height });
    await expect.poll(() => shows(page)).toEqual({ ...WHOLE, stop: "2" });
    await stopButton(page).click();
    await expect(card(page)).toHaveCount(0);
    // As the answer to a message, while the pane is open.
    await pane(page).getByRole("button", { name: "Close assistant" }).click();
    await openPane(page);
    expect(await page.evaluate(() => document.body.dataset.builderSheet)).toBe("1");
    await ask(page, "Publish it after all", publish(here.id));
    await expect.poll(() => shows(page)).toEqual({ ...WHOLE, stop: "2" });
    await stopButton(page).click();
    await expect(card(page)).toHaveCount(0);
  });
});
