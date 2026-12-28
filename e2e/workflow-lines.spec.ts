import { test, expect, type Page } from "@playwright/test";
import { tileParts } from "../src/components/workflow-canvas/tile-geometry";
import { judge } from "../src/components/workflow-canvas/way-checker";
import { isAllowedConsoleError } from "./console-allowlist";
import { createProject, closeAll, invitePerson, runTag, share, type Person } from "./sharing-support";
import { routeHouse, trackConsole, type ConsoleError } from "./support";
import { isCurve, layoutOf, linesOf, pickUp, placesOf, racks, read, select, settled, tile, write } from "./workflow-racks";

/**
 * Lines that go around the tiles in their way, in the browser: where the
 * real ports are, through a drag, a run that ends meanwhile and Undo, and on
 * the canvases nobody can change.
 */

type Made = Awaited<ReturnType<typeof racks>>;
const quiet = (errors: ConsoleError[]) => expect(errors.filter((e) => !isAllowedConsoleError(e.text, e.url))).toEqual([]);
/** The one line of the arranged workflow that passes behind a tile. */
const passing = (made: Made) => `src:${made.population}->${made.keyed}:right:0`;
/** Its way: along its own row, and up in the gap before its reader. */
const AROUND = "M162 364 L440 364 C480 364 480 228 520 228 L554 228";
const other = (lines: Record<string, string>, id: string) => Object.fromEntries(Object.entries(lines).filter(([line]) => line !== id));

/** What the drawn lines pass through, by the tiles as they stand. */
async function passesThrough(page: Page): Promise<string[]> {
  const tiles = Object.entries(await placesOf(page)).map(([id, at]) => ({ id, kind: id.startsWith("src:") ? ("source" as const) : ("node" as const), ...at }));
  return Object.entries(await linesOf(page)).flatMap(([id, path]) => {
    const [, from, to] = /^(.*)->([^:]*):/.exec(id)!;
    return judge(path, { from, to }, tiles).through.map((part) => `${id} through ${part}`);
  });
}

/** How far each line's two ends are from the middle of their ports, in the
 * canvas's units: a line starts at the port's rim, 6 out, and ends in its
 * arrowhead, 10 before. */
const offPorts = (page: Page) =>
  page.evaluate(() => {
    const zoom = new DOMMatrix(getComputedStyle(document.querySelector(".react-flow__viewport")!).transform).a;
    const port = (node: string, side: "source" | "target", handle: string) => {
      const box = [...document.querySelectorAll<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(node)}"] .react-flow__handle.${side}`)]
        .find((el) => side === "source" || el.dataset.handleid === handle)!
        .getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    return [...document.querySelectorAll<SVGGElement>(".react-flow__edge")].map((el) => {
      const path = el.querySelector<SVGPathElement>(".react-flow__edge-path")!;
      const [, from, to, handle] = /^(.*)->([^:]*):([^:]*):/.exec(el.dataset.id!)!;
      const at = (length: number) => {
        const p = path.getPointAtLength(length).matrixTransform(path.getScreenCTM()!);
        return { x: p.x, y: p.y };
      };
      const far = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y) / zoom;
      return [far(at(0), port(from, "source", "")), far(at(path.getTotalLength()), port(to, "target", handle))].map(Math.round);
    });
  });

test("a line goes around the tile in its way, follows a drag on a curve, and is at the drop what a fresh page draws", async ({ page }) => {
  const errors = trackConsole(page);
  const made = await racks(page, "drag");
  const bent = passing(made);
  await page.goto(`/workflows/${made.id}`);
  await settled(page);

  await test.step("one line of four bends, port to port, and none passes through a tile", async () => {
    const lines = await linesOf(page);
    expect(Object.keys(lines)).toHaveLength(4);
    expect(lines[bent]).toBe(AROUND);
    for (const [id, d] of Object.entries(other(lines, bent))) expect(isCurve(d), id).toBe(true);
    expect(await passesThrough(page)).toEqual([]);
    expect(await offPorts(page)).toEqual([[6, 10], [6, 10], [6, 10], [6, 10]]);
  });

  await test.step("a selection, a zoom and a pan change no line", async () => {
    const before = await linesOf(page);
    await select(page, made.joined);
    await page.getByRole("button", { name: "Zoom out" }).click();
    await page.waitForTimeout(300);
    expect(await linesOf(page)).toEqual(before);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Fit to view" }).click();
    await page.waitForTimeout(350);
  });

  await test.step("another tile's drag leaves the bent line as it is, and the drop draws it anew", async () => {
    // The tile in its way goes down half a row, and still is.
    await pickUp(page, made.joined, 0, 72);
    expect((await linesOf(page))[bent]).toBe(AROUND);
    await page.mouse.up();
    await expect.poll(async () => (await layoutOf(page, made.id)).steps[made.joined]).toEqual({ x: 288, y: 256 });
    const dropped = await linesOf(page);
    expect(dropped[bent]).not.toBe(AROUND);
    expect(isCurve(dropped[bent])).toBe(false);
    expect(await passesThrough(page)).toEqual([]);
    await page.reload();
    await settled(page);
    expect(await linesOf(page)).toEqual(dropped);
  });

  await test.step("the dragged tile's own line is a curve until the drop", async () => {
    const before = await linesOf(page);
    await pickUp(page, `src:${made.population}`, 0, 72);
    const during = await linesOf(page);
    expect(isCurve(during[bent])).toBe(true);
    expect(other(during, bent)).toEqual(other(before, bent));
    await page.mouse.up();
    await expect.poll(async () => isCurve((await linesOf(page))[bent])).toBe(false);
    expect(await passesThrough(page)).toEqual([]);
  });

  await test.step("an arrow key, Arrange and Undo leave what a fresh page draws", async () => {
    const asFresh = async () => {
      const shown = await linesOf(page);
      const places = await placesOf(page);
      await expect.poll(async () => {
        const saved = await layoutOf(page, made.id);
        return { ...saved.steps, ...Object.fromEntries(Object.entries(saved.sources).map(([name, at]) => [`src:${name}`, at])) };
      }).toEqual(places);
      const fresh = await page.context().newPage();
      await fresh.goto(`/workflows/${made.id}`);
      await settled(fresh);
      expect(await linesOf(fresh)).toEqual(shown);
      await fresh.close();
    };
    await select(page, made.keyed);
    await page.keyboard.press("ArrowUp");
    await asFresh();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Arrange by dependency" }).click();
    await expect.poll(async () => (await linesOf(page))[bent]).toBe(AROUND);
    await asFresh();
    await page.getByRole("button", { name: /^Undo/ }).click();
    await expect.poll(async () => (await linesOf(page))[bent]).not.toBe(AROUND);
    await asFresh();
  });

  await test.step("a link being made is drawn as a curve", async () => {
    const port = page.locator(`.react-flow__node[data-id="src:${made.population}"] .react-flow__handle.source`);
    const box = (await port.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 80, box.y - 60, { steps: 6 });
    const pending = await page.locator(".react-flow__connection path").getAttribute("d");
    expect(isCurve(pending!)).toBe(true);
    await page.mouse.up();
  });
  quiet(errors);
});

test("a run that ends in mid-drag moves no line and leaves the drag one Undo", async ({ page }) => {
  const errors = trackConsole(page);
  const made = await racks(page, "run");
  const bent = passing(made);
  await page.goto(`/workflows/${made.id}`);
  await settled(page);
  const before = await placesOf(page);

  // The run's end is held back until the tile is in hand.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/runs\/[^/]+$/, async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole("button", { name: "Run all" }).click();
  await page.locator("[data-confirm-run]").click();
  await expect
    .poll(async () => (await read<{ runs: { outcome: string | null }[] }>(page, `/api/recipes/${made.id}/runs`)).runs.map((r) => r.outcome !== null))
    .toEqual([true]);
  await page.waitForTimeout(400);
  await pickUp(page, `src:${made.bikes}`, -40, 200);
  const during = { places: await placesOf(page), lines: await linesOf(page) };
  expect(during.lines[bent]).toBe(AROUND);

  const again = page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname === `/api/recipes/${made.id}`);
  release();
  await again;
  await expect(page.locator("[data-run-dock]")).toHaveAttribute("data-run-dock", "ended", { timeout: 30_000 });
  await page.waitForTimeout(300);
  expect(await placesOf(page)).toEqual(during.places);
  expect(await linesOf(page)).toEqual(during.lines);
  // The run gave the steps their marks, and no line moved for them.
  await page.mouse.up();
  await expect.poll(async () => (await layoutOf(page, made.id)).sources[made.bikes]).not.toEqual(before[`src:${made.bikes}`]);

  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect.poll(async () => placesOf(page)).toEqual(before);
  await expect.poll(async () => (await linesOf(page))[bent]).toBe(AROUND);
  quiet(errors);
});

test("a line whose port lies under another tile keeps its curve, and bends once the port is free", async ({ page }) => {
  const errors = trackConsole(page);
  const made = await racks(page, "covered");
  const line = `src:${made.districts}->${made.joined}:left:0`;
  await write(page, made.id, "PUT", `/api/recipes/${made.id}/layout`, {
    steps: { [made.joined]: { x: 528, y: 40 }, [made.keyed]: { x: 768, y: 184 } },
    sources: { [made.districts]: { x: 48, y: 40 }, [made.population]: { x: 120, y: 48 }, [made.bikes]: { x: 48, y: 328 } },
    notes: [],
  });
  await page.goto(`/workflows/${made.id}`);
  await settled(page);
  expect(isCurve((await linesOf(page))[line])).toBe(true);
  await pickUp(page, `src:${made.population}`, 168, -8);
  await page.mouse.up();
  await expect.poll(async () => (await placesOf(page))[`src:${made.population}`]).toEqual({ x: 288, y: 40 });
  await expect.poll(async () => isCurve((await linesOf(page))[line])).toBe(false);
  expect(await passesThrough(page)).toEqual([]);
  quiet(errors);
});

test("the words of an edited step's lines stand on their bent lines and cover no tile", async ({ page }) => {
  const made = await racks(page, "words");
  await write(page, made.id, "POST", `/api/recipes/${made.id}/runs`, undefined);
  await expect.poll(async () => (await read<{ recipe: { steps: { output: unknown }[] } }>(page, `/api/recipes/${made.id}`)).recipe.steps.every((s) => s.output !== null), { timeout: 30_000 }).toBe(true);
  // The last step reads the racks from now on: its link to them is proposed,
  // and the one to the population is what its dataset was built from. Both
  // pass behind the join.
  await write(page, made.id, "PATCH", `/api/recipes/${made.id}/steps/${made.keyed}`, {
    parameters: { left: `${made.districts}_joined`, right: made.bikes, left_key: "name", right_key: "name", name: `${made.districts}_keyed` },
  });
  await page.goto(`/workflows/${made.id}`);
  await settled(page);
  const words = await page.locator("[data-workflow-canvas] [data-bent]").evaluateAll((all) =>
    all.map((el) => {
      const [x, y] = /translate\((-?[\d.]+)px, ?(-?[\d.]+)px\)$/.exec((el as HTMLElement).style.transform)!.slice(1).map(Number);
      return { word: el.textContent, x, y, w: (el as HTMLElement).offsetWidth, h: (el as HTMLElement).offsetHeight };
    }),
  );
  expect(words.map((w) => w.word).sort()).toEqual(["built from", "proposed"]);
  const parts = Object.entries(await placesOf(page)).flatMap(([id, at]) => tileParts(id.startsWith("src:") ? "source" : "node", at));
  for (const { word, x, y, w, h } of words) {
    expect(h, word!).toBe(16);
    const over = parts.filter((p) => x - w / 2 < p.right && x + w / 2 > p.left && y - h / 2 < p.bottom && y + h / 2 > p.top);
    expect(over, word!).toEqual([]);
  }
  expect(await passesThrough(page)).toEqual([]);
});

test("a locked canvas and a Viewer's draw the same way, with no port to link from", async ({ browser, page, request, baseURL }) => {
  const errors = trackConsole(page);
  const untouchable = async (on: Page) => {
    await expect.poll(async () => Object.values(await linesOf(on)).filter((d) => d === AROUND).length).toBe(1);
    expect(await passesThrough(on)).toEqual([]);
    await expect(on.locator("[data-workflow-canvas] .react-flow__handle:visible")).toHaveCount(0);
    // A pull from where a port would be makes no link.
    const box = (await on.locator('.react-flow__node [data-v="badge"]').first().boundingBox())!;
    await on.mouse.move(box.x + box.width + 2, box.y + box.height / 2);
    await on.mouse.down();
    await on.mouse.move(box.x + box.width + 80, box.y + box.height / 2 + 40, { steps: 5 });
    await expect(on.locator(".react-flow__connection")).toHaveCount(0);
    await on.mouse.up();
  };

  await test.step("locked", async () => {
    const made = await racks(page, "locked");
    await page.goto(`/workflows/${made.id}`);
    await settled(page);
    await page.getByRole("button", { name: "Lock canvas" }).click();
    await untouchable(page);
  });

  await test.step("a Viewer's", async () => {
    const tag = runTag();
    const people: Person[] = [];
    try {
      const [ada, bo] = await Promise.all(["Ada", "Bo"].map((first) => invitePerson(browser, request, baseURL!, first, tag)));
      people.push(ada, bo);
      await Promise.all(people.map((p) => routeHouse(p.context, { basemapStyleStub: true })));
      const hers = await ada.context.newPage();
      const made = await racks(hers, `ada_${tag}`);
      const project = await createProject(ada, `Lines ${tag}`, { addRecipes: [made.id] });
      await share(ada, project, bo, "viewer");
      const his = await bo.context.newPage();
      await his.goto(`/workflows/${made.id}`);
      await settled(his);
      await expect(his.getByText("View only").first()).toBeVisible();
      await untouchable(his);
      await expect(tile(his, made.joined)).toBeVisible();
    } finally {
      await closeAll(people);
    }
  });
  quiet(errors);
});
