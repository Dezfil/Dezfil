// A list with nothing to show, on the seven list pages: one block in the
// list's place says that it loads, that it did not load, that it is empty or
// that nothing matches, 72px under a toolbar that stays where it is. Every
// answer is the test's own, so each state stands while it is measured and no
// row is left behind; the one case that needs a real import says so.
import { test, expect, type Page } from "@playwright/test";
import { answerLists, inProject, LISTS, OWN, sideways, VIEWED, type ListPage } from "./list-answers";

const pages = Object.values(LISTS);
const scoped = pages.filter((p) => p.scoped);
const sorted = pages.filter((p) => p.sort);
const four = (p: ListPage) => ["Quays", "Roads", "Trees", "Wells"].map(p.item);

const place = (page: Page) => page.locator("[data-list-shows]");
const shows = (page: Page, state: string) => expect(place(page), `the list's place shows ${state}`).toHaveAttribute("data-list-shows", state);
const sign = (page: Page) => page.locator("[data-sign]");
const block = (page: Page, name: string) => place(page).getByRole("button", { name, exact: true });
const search = (page: Page, p: ListPage) => page.getByRole("textbox", { name: p.search });
const filter = (page: Page) => page.getByRole("button", { name: "Filter by project" });

/** Where the page's fixed parts stand, to the tenth of a pixel, and how far
 * the sign hangs under the toolbar. */
const stand = (page: Page) =>
  page.evaluate(() => {
    const at = (el: Element | null | undefined) => {
      const box = el?.getBoundingClientRect();
      return box ? [box.x, box.y].map((n) => Math.round(n * 10) / 10) : null;
    };
    const main = document.querySelector("main")!;
    const field = main.querySelector('input[aria-label^="Search"]')!;
    const toolbar = field.closest("[class*=toolbar]")!;
    const mark = main.querySelector("[data-sign]");
    return {
      title: at(main.querySelector("h1")),
      toolbar: at(toolbar),
      search: at(field.closest("label")),
      sort: at(main.querySelector('select[aria-label^="Sort"]')),
      drop: mark ? Math.round((mark.getBoundingClientRect().top - toolbar.getBoundingClientRect().bottom) * 10) / 10 : null,
    };
  });

/** Every state of one page in turn, each once it stands. */
async function* states(page: Page, answers: Awaited<ReturnType<typeof answerLists>>, p: ListPage, at: string, list: string) {
  answers.say(list, "hold");
  await page.goto(at);
  await shows(page, "loading");
  // Only after its quiet moment.
  await expect(sign(page)).toBeVisible();
  yield "loading";
  await answers.release(list, { status: 500, words: "No." });
  await shows(page, "failed");
  yield "failed";
  if (p !== LISTS.users && p !== LISTS.templates) {
    answers.say(list, { items: [] });
    await block(page, "Try again").click();
    await shows(page, "empty");
    yield "empty";
  }
  answers.say(list, { items: four(p) });
  await page.goto(at);
  await shows(page, "list");
  yield "list";
  await search(page, p).fill("hexbin");
  await shows(page, "none");
  yield "none";
}

for (const [width, height] of [[1440, 900], [390, 844]] as const) {
  test(`the block hangs 72px under a toolbar that stays, in every state of every page, at ${width}px`, async ({ page, context }) => {
    await page.setViewportSize({ width, height });
    const answers = await answerLists(context);
    const looked: string[] = [];
    const go = async (p: ListPage, at: string, list: string, name: string) => {
      answers.reset();
      let first: Awaited<ReturnType<typeof stand>> | null = null;
      for await (const state of states(page, answers, p, at, list)) {
        const now = await stand(page);
        looked.push(`${name} ${state}`);
        expect.soft(now.drop, `${name}, ${state}: the sign under the toolbar`).toBe(state === "list" ? null : 72);
        first ??= now;
        const fixed = (s: typeof now) => ({ title: s.title, toolbar: s.toolbar, ...(width === 1440 ? { search: s.search, sort: s.sort } : {}) });
        expect.soft(fixed(now), `${name}, ${state}: what stands`).toEqual(fixed(first));
      }
    };
    for (const p of pages) await go(p, p.path, p.list, p.title);
    for (const p of scoped) await go(p, `${p.path}?project=${encodeURIComponent(OWN)}`, inProject(p, OWN), `${p.title} in a project`);
    expect(looked).toHaveLength(7 * 4 + 5 + 3 * 5);
  });
}

test("on a phone the title and the button share the first row, and the line runs under both", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const answers = await answerLists(context);
  const long = "Coastal survey of the northern harbour basin 2027";
  for (const [items, state] of [[four, "list"], [() => [], "empty"]] as const) {
    for (const p of [...scoped, LISTS.projects]) {
      answers.reset();
      answers.say("/api/projects", { items: [LISTS.projects.item(long)] });
      answers.say(p.list, { items: items(p) });
      answers.say(inProject(p, long), { items: items(p) });
      await page.goto(p.scoped ? `${p.path}?project=${encodeURIComponent(long)}` : p.path);
      await shows(page, state);
      const rows = await page.locator("[data-list-heading]").evaluate((heading) => {
        const at = (el: Element | null) => {
          const box = el?.getBoundingClientRect();
          return box ? { top: box.top, bottom: box.bottom, left: box.left, right: box.right } : null;
        };
        return { heading: at(heading)!, title: at(heading.querySelector("h1"))!, button: at(heading.querySelector("a, button"))!, line: at(heading.querySelector("p")) };
      });
      expect.soft(rows.button.top < rows.title.bottom && rows.button.right <= rows.heading.right + 1, `${p.title}, ${state}: beside the title`).toBe(true);
      if (p.scoped) {
        expect.soft([rows.line!.top >= rows.button.bottom, Math.round(rows.line!.left), Math.round(rows.line!.right)], `${p.title}, ${state}: the line`)
          .toEqual([true, Math.round(rows.heading.left), Math.round(rows.heading.right)]);
      }
      // No band without anything in it.
      expect.soft(rows.heading.bottom - (rows.line ?? rows.button).bottom, `${p.title}, ${state}: under the last row`).toBeLessThan(2);
    }
  }
});

test("a quick answer shows no sign, and a slow one shows it in place", async ({ page, context }) => {
  // Every sign that was ever drawn on the page.
  await page.addInitScript(() => {
    const drawn: string[] = [];
    Object.assign(window, { __drawn: drawn });
    new MutationObserver(() => {
      const is = document.querySelector("[data-sign]")?.getAttribute("data-sign");
      if (is && drawn.at(-1) !== is) drawn.push(is);
    }).observe(document, { childList: true, subtree: true, attributes: true });
  });
  const answers = await answerLists(context);
  const drawn = () => page.evaluate(() => (window as unknown as { __drawn: string[] }).__drawn);
  const { maps } = LISTS;
  answers.say(maps.list, { items: four(maps) });
  await page.goto(maps.path);
  await shows(page, "list");
  expect(await drawn()).toEqual([]);

  answers.say(maps.list, "hold");
  await page.goto(maps.path);
  await expect(sign(page)).toBeVisible();
  expect(await drawn()).toEqual(["loading"]);
  await expect(place(page)).toContainText("Reading your maps…");
  // Never empty before the answer.
  await answers.release(maps.list, { items: four(maps) });
  await shows(page, "list");
  expect(await drawn()).toEqual(["loading"]);
});

test("each kind of failure says what happened, keeps the server's words closed, and Try again loads the list", async ({ page, context }) => {
  const answers = await answerLists(context);
  const kinds = [
    ["the server is busy", { status: 503, code: "at_capacity", words: "Too many requests are running." }, "The server is busy. Try again in a moment.", "Too many requests are running."],
    ["too long", { status: 504, html: "<h1>Gateway</h1>" }, "The server did not answer in time. Try again in a moment.", "Request failed (504)"],
    ["anything else", { status: 500, words: "The disk is not there." }, "Something went wrong on the server. Try again in a moment.", "The disk is not there."],
    ["no answer", "drop", "The server can’t be reached. Check your connection, then try again.", null],
  ] as const;
  for (const p of pages) {
    const heading = p === LISTS.users || p === LISTS.templates ? `The ${p.title.toLowerCase()} didn't load` : `Your ${p.title.toLowerCase()} didn't load`;
    for (const [what, say, sentence, words] of kinds) {
      answers.reset();
      answers.say(p.list, say);
      await page.goto(p.path);
      const alert = place(page).getByRole("alert");
      await expect(alert, `${p.title}, ${what}`).toHaveText(`${heading}${sentence}`);
      const detail = place(page).locator("details");
      if (words === null) await expect(detail).toHaveCount(0);
      else {
        await expect(detail).not.toHaveAttribute("open", /.*/);
        await expect(detail.getByText(words)).toBeHidden();
        await detail.locator("summary").click();
        await expect(detail.getByText(words, { exact: true })).toBeVisible();
      }
      answers.say(p.list, { items: four(p) });
      await block(page, "Try again").click();
      await shows(page, "list");
      await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
    }
  }
});

test("the empty list holds the page's one button, and a project one can only view holds none", async ({ page, context }) => {
  const answers = await answerLists(context);
  for (const p of [LISTS.maps, LISTS.data, LISTS.workflows, LISTS.projects, LISTS.connections]) {
    answers.reset();
    answers.say(p.list, { items: [] });
    await page.goto(p.path);
    await shows(page, "empty");
    const { name, role } = p.action!;
    // The heading's own is hidden and its room kept.
    const own = page.locator("[data-list-heading]").locator(role === "link" ? "a" : "button");
    await expect(own).toBeHidden();
    expect((await own.boundingBox())!.width).toBeGreaterThan(80);
    await expect(page.locator("main").getByRole("button", { name, exact: true })).toHaveCount(1);
    await expect(block(page, name)).toBeVisible();
  }
  for (const p of scoped) {
    const what = p === LISTS.data ? "data" : p.title.toLowerCase();
    for (const [project, sentence, buttons] of [
      [OWN, /goes into this project\.$/, [p.action!.name]],
      [VIEWED, /You can view this project, but you cannot add to it\.$/, []],
    ] as const) {
      answers.reset();
      answers.say(inProject(p, project), { items: [] });
      answers.say(p.list, { items: four(p) });
      await page.goto(`${p.path}?project=${encodeURIComponent(project)}`);
      await expect(place(page).getByRole("heading"), p.title).toHaveText(`No ${what} in ${project} yet`);
      await expect(place(page).locator("p")).toHaveText(sentence);
      expect(await place(page).getByRole("button").allTextContents()).toEqual(buttons);
      await expect(filter(page)).toContainText(project);
    }
  }
});

test("a project that is gone says so, and Show all opens the whole list with the focus on the title", async ({ page, context }) => {
  const answers = await answerLists(context);
  for (const p of scoped) {
    answers.reset();
    answers.say(p.list, { items: four(p) });
    answers.say(inProject(p, "gone"), { status: 404, code: "not_found", words: "No project with id gone." });
    await page.goto(`${p.path}?project=gone`);
    await expect(place(page).getByRole("heading")).toHaveText("This project can't be opened");
    await expect(filter(page)).toContainText("This project");
    await block(page, `Show all ${p === LISTS.data ? "data" : p.title.toLowerCase()}`).click();
    await shows(page, "list");
    await expect(page).toHaveURL(new RegExp(`${p.path}$`));
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
    await expect(filter(page)).toContainText("All projects");
  }
});

test("the project filter keeps its name and its rows while the picked list loads and after it failed", async ({ page, context }) => {
  const answers = await answerLists(context);
  for (const p of scoped) {
    answers.reset();
    answers.say(p.list, { items: four(p) });
    answers.say(inProject(p, OWN), "hold");
    answers.say("/api/projects", "hold");
    await page.goto(`${p.path}?project=${encodeURIComponent(OWN)}`);
    // Opened by its address: no name yet, and never All projects.
    await expect(filter(page)).toContainText("This project");
    const names = { items: [LISTS.projects.item(OWN), LISTS.projects.item(VIEWED)] };
    await answers.release("/api/projects", names);
    await answers.release(inProject(p, OWN), { status: 500 });
    await shows(page, "failed");
    await expect(filter(page)).toContainText(OWN);
    await filter(page).click();
    const menu = page.getByRole("menu", { name: "Filter by project" });
    await expect(menu.getByRole("menuitem")).toHaveCount(4);
    // From one project to the next: the other's name, at once.
    answers.say(inProject(p, VIEWED), "hold");
    await menu.getByRole("menuitem", { name: VIEWED }).click();
    await shows(page, "loading");
    await expect(filter(page)).toContainText(VIEWED);
    await answers.release(inProject(p, VIEWED), { items: [] });
    await shows(page, "empty");
  }
});

test("typing moves nothing and the count says what is left; each Clear brings the list back with the focus in the search", async ({ page, context }) => {
  const answers = await answerLists(context);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const p of sorted) {
      answers.reset();
      answers.say(p.list, { items: four(p) });
      await page.goto(p.path);
      await shows(page, "list");
      const parts = () =>
        page.evaluate(() => {
          const parts = [...document.querySelectorAll("main [data-list-heading] *, main [class*=toolbar], main [class*=toolbar] *")];
          return parts
            .filter((el) => !el.closest("svg") && !el.closest("[data-list-count]"))
            .map((el) => {
              const { x, y, width, height } = el.getBoundingClientRect();
              return [el.tagName, ...[x, y, width, height].map((n) => Math.round(n * 10) / 10)].join(" ");
            });
        });
      const before = await parts();
      await search(page, p).pressSequentially("hexbin");
      await shows(page, "none");
      expect(await parts(), `${p.title} at ${width}`).toEqual(before);
      await expect(page.locator("[data-list-count]")).toHaveText("0 of 4 shown");
      await expect(place(page).getByRole("heading")).toContainText("“hexbin”");
      await block(page, "Clear search").click();
      await shows(page, "list");
      await expect(search(page, p)).toBeFocused();
      await expect(page.locator("[data-list-count]")).toHaveText("");
    }
  }
});

test("a chip for every source leaves the search and Sort where they were", async ({ page, context }) => {
  const answers = await answerLists(context);
  const { data } = LISTS;
  const long = "Harbour dredging and shoreline survey, all quarters";
  const sources = ["upload", "overture", "osm", "postgis", "url", "operation", "sketch", "template"];
  answers.say("/api/projects", { items: [LISTS.projects.item(long)] });
  answers.say(inProject(data, long), "hold");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${data.path}?project=${encodeURIComponent(long)}`);
  await expect(filter(page)).toContainText(long);
  await expect(sign(page)).toBeVisible();
  const fixed = async () => ({ ...(await stand(page)), drop: null });
  const before = await fixed();
  await answers.release(inProject(data, long), { items: sources.map((source) => ({ ...(data.item(`The ${source}`) as object), source })) });
  await shows(page, "list");
  await expect(page.getByRole("group", { name: "Filter tables" }).getByRole("button")).toHaveCount(9);
  expect(await fixed()).toEqual(before);
});

test("a long search is cut to one line, and no list page scrolls sideways", async ({ page, context }) => {
  const answers = await answerLists(context);
  for (const p of pages) {
    answers.reset();
    answers.say(p.list, { items: four(p) });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(p.path);
    await shows(page, "list");
    await search(page, p).fill("a very long search that nobody would type and that has to be cut to one line somewhere");
    await shows(page, "none");
    for (const width of [1440, 1024, 701, 700, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const lines = await place(page).getByRole("heading").evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
      const over = await sideways(page);
      expect.soft([lines, over], `${p.title} at ${width}: lines of the heading, pixels too wide`).toEqual([1, 0]);
    }
  }
});

test("the title has the focus once the first dataset, added from the block, stands in the list", async ({ page, context }) => {
  const answers = await answerLists(context);
  const { data } = LISTS;
  let landed = false;
  // Empty until the import is through, then the list with it.
  page.on("response", (response) => {
    if (response.request().method() === "POST" && new URL(response.url()).pathname.startsWith("/api/") && response.ok()) {
      landed = true;
      answers.say(data.list, { items: [data.item("Buoys")] });
    }
  });
  answers.say(data.list, { items: [] });
  await page.goto(data.path);
  await block(page, "Add data").click();
  const dialog = page.getByRole("dialog", { name: "Add data" });
  await expect(dialog).toBeVisible();
  await dialog.locator('input[type="file"]').setInputFiles({
    name: `list_states_${Date.now().toString(36)}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from("name,lng,lat\nBuoy,7.10,53.52\n"),
  });
  await shows(page, "list");
  expect(landed).toBe(true);
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
});

test("the empty list's button takes the focus from the heading's, which hides", async ({ page, context }) => {
  const answers = await answerLists(context);
  const { projects } = LISTS;
  answers.say(projects.list, "hold");
  await page.goto(projects.path);
  const own = page.locator("[data-list-heading]").getByRole("button", { name: "New project" });
  await own.focus();
  await expect(own).toBeFocused();
  await answers.release(projects.list, { items: [] });
  await shows(page, "empty");
  await expect(own).toBeHidden();
  await expect(block(page, "New project")).toBeFocused();
});

test("with forced colours the sign, the heading and the button are drawn; with reduced motion the mark is still", async ({ page, context }) => {
  const answers = await answerLists(context);
  const { maps } = LISTS;
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  answers.say(maps.list, "hold");
  await page.goto(maps.path);
  await expect(sign(page)).toBeVisible();
  // The mark is drawn anew every frame: its shapes over half a second.
  const shapes = () =>
    sign(page).evaluate(async (el) => {
      const seen = new Set<string>();
      for (const began = performance.now(); performance.now() - began < 500; ) {
        seen.add([...el.querySelectorAll("path")].map((path) => path.getAttribute("d")).join(" "));
        await new Promise((frame) => requestAnimationFrame(frame));
      }
      return seen.size;
    });
  expect(await shapes(), "shapes of the mark with reduced motion").toBe(1);
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "no-preference" });
  expect(await shapes(), "shapes of the mark without").toBeGreaterThan(5);
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await answers.release(maps.list, { items: [] });
  await shows(page, "empty");
  const drawn = await place(page).evaluate((el) => {
    const system = (name: string) => {
      const probe = document.body.appendChild(document.createElement("i"));
      probe.style.color = name;
      const { color } = getComputedStyle(probe);
      probe.remove();
      return color;
    };
    const tile = getComputedStyle(el.querySelector("[data-sign]")!);
    const button = getComputedStyle(el.querySelector("button")!);
    const canvas = system("Canvas");
    return {
      sign: tile.color === system("CanvasText"),
      edge: tile.borderTopWidth === "1px" && tile.borderTopColor !== canvas,
      heading: getComputedStyle(el.querySelector("h2")!).color !== canvas,
      button: button.color !== button.backgroundColor,
    };
  });
  expect(drawn).toEqual({ sign: true, edge: true, heading: true, button: true });
});
