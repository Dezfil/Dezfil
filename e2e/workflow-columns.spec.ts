import { test, expect, type Page } from "@playwright/test";
import { isAllowedConsoleError } from "./console-allowlist";
import { trackConsole } from "./support";
import { addStep, atRest, layoutOf, placesOf, racks, read, select, settled, stepsOf, tile, write, type Places } from "./workflow-racks";

/**
 * Where a new tile lands: in the column after what it reads, in the next
 * free row. A tool added beside a selected tile is saved there and undone
 * in one step; steps another client adds land on an open page as a reload
 * shows them, and are saved with that page's next move, not before.
 */

/** Runs the workflow with the news of its end held back, so that another
 * client can change it meanwhile: the page reads it again on that news. */
async function runHeldBack(page: Page, id: string) {
  let release = () => {};
  const changed = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/runs\/[^/]+$/, async (route) => {
    await changed;
    await route.continue();
  });
  await page.getByRole("button", { name: "Run all" }).click();
  await page.locator("[data-confirm-run]").click();
  await expect
    .poll(async () => (await read<{ runs: { outcome: string | null }[] }>(page, `/api/recipes/${id}/runs`)).runs.map((r) => r.outcome !== null))
    .toEqual([true]);
  return release;
}

test("a tool added with a tile selected lands in the next column's free row, and one Undo takes it back", async ({ page }) => {
  const consoleErrors = trackConsole(page);
  const made = await racks(page, "hand");
  await page.goto(`/workflows/${made.id}`);
  await settled(page);
  const pane = page.locator("[data-canvas-pane]");
  const addBuffer = async () => {
    const before = new Set((await stepsOf(page, made.id)).map((s) => s.id));
    await pane.getByRole("tab", { name: /^Tools/ }).click();
    await pane.getByRole("button", { name: "Add Buffer" }).click();
    await expect.poll(async () => (await stepsOf(page, made.id)).length).toBe(before.size + 1);
    return (await stepsOf(page, made.id)).find((s) => !before.has(s.id))!;
  };
  const savedPlace = (id: string) => expect.poll(async () => (await layoutOf(page, made.id)).steps[id]);

  await test.step("beside the first table: the free row above the join", async () => {
    await select(page, `src:${made.districts}`);
    const added = await addBuffer();
    expect(added.parameters.input).toBe(made.districts);
    await savedPlace(added.id).toEqual({ x: 288, y: 40 });
    expect((await placesOf(page))[added.id]).toEqual({ x: 288, y: 40 });
    await page.getByRole("button", { name: /^Undo/ }).click();
    await expect.poll(async () => (await stepsOf(page, made.id)).length).toBe(2);
    await savedPlace(added.id).toBeUndefined();
  });

  await test.step("beside the second: under the join", async () => {
    await select(page, `src:${made.bikes}`);
    const added = await addBuffer();
    await savedPlace(added.id).toEqual({ x: 288, y: 328 });
  });

  await test.step("with nothing selected: in view, not in a column", async () => {
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Fit to view" }).click();
    await page.waitForTimeout(350);
    const added = await addBuffer();
    expect(added.parameters.input).toBeUndefined();
    // Near the middle of what is in view, or to the right of what stands there.
    await savedPlace(added.id).toBeDefined();
    const box = (await tile(page, added.id).boundingBox())!;
    const stage = (await page.locator("[data-flow-area]").boundingBox())!;
    expect(Math.abs(box.y + box.height / 2 - (stage.y + stage.height / 2))).toBeLessThan(stage.height / 4);
  });

  expect(consoleErrors.filter((e) => !isAllowedConsoleError(e.text, e.url))).toEqual([]);
});

test("steps another client adds land in columns on the open page, as a reload shows them, and are saved with the next move", async ({ page }) => {
  const consoleErrors = trackConsole(page);
  const made = await racks(page, "agent");
  await page.goto(`/workflows/${made.id}`);
  await settled(page);
  const before = await placesOf(page);
  const saved = await layoutOf(page, made.id);
  const layoutWrites: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "PUT" && /\/layout$/.test(r.url())) layoutWrites.push(r.url());
  });
  const landed: Places = {};

  await test.step("the page reads the workflow again when its run ends, and shows both", async () => {
    const release = await runHeldBack(page, made.id);
    for (const [name, y] of [["near", 328], ["far", 472]] as const) {
      const id = await addStep(page, made.id, "buffer", { input: `${made.districts}_joined`, distance: 100, name: `${made.districts}_${name}` });
      landed[id] = { x: 528, y };
    }
    release();
    await expect(page.locator("[data-node][data-kind='node']")).toHaveCount(4);
    expect(await placesOf(page)).toEqual({ ...before, ...landed });
  });

  await test.step("a reload shows the same spots, and nothing was written", async () => {
    await page.reload();
    await settled(page);
    expect(await placesOf(page)).toEqual({ ...before, ...landed });
    expect(layoutWrites).toEqual([]);
    expect((await layoutOf(page, made.id)).updatedAt).toBe(saved.updatedAt);
  });

  await test.step("the next move saves them with it", async () => {
    // An arrow key moves the selected tile, and each press is a finished move.
    await select(page, `src:${made.population}`);
    await page.keyboard.press("ArrowDown");
    await expect.poll(async () => (await layoutOf(page, made.id)).steps).toEqual({ ...saved.steps, ...landed });
    expect((await layoutOf(page, made.id)).sources[made.population].y).toBeGreaterThan(328);
  });

  expect(consoleErrors.filter((e) => !isAllowedConsoleError(e.text, e.url))).toEqual([]);
});

test("a step that another client added and put somewhere stands there on the open page, and no other tile moves", async ({ page }) => {
  const consoleErrors = trackConsole(page);
  const made = await racks(page, "placed");
  await page.goto(`/workflows/${made.id}`);
  await settled(page);
  const before = await placesOf(page);
  const release = await runHeldBack(page, made.id);
  const added = await addStep(page, made.id, "buffer", { input: `${made.districts}_joined`, distance: 100, name: `${made.districts}_placed` });
  const { steps, sources } = await layoutOf(page, made.id);
  // They moved the population table as well: a move shows on the next load.
  await write(page, made.id, "PUT", `/api/recipes/${made.id}/layout`, {
    steps: { ...steps, [added]: { x: 288, y: 472 } },
    sources: { ...sources, [made.population]: { x: 48, y: 472 } },
    notes: [],
  });
  release();
  await expect(tile(page, added)).toBeVisible();
  expect(await placesOf(page)).toEqual({ ...before, [added]: { x: 288, y: 472 } });
  await page.reload();
  await settled(page);
  expect(await placesOf(page)).toEqual({ ...before, [added]: { x: 288, y: 472 }, [`src:${made.population}`]: { x: 48, y: 472 } });
  expect(consoleErrors.filter((e) => !isAllowedConsoleError(e.text, e.url))).toEqual([]);
});

test("the place a step was pasted at is free again once the step has moved", async ({ page }) => {
  const made = await racks(page, "paste");
  await page.goto(`/workflows/${made.id}`);
  await settled(page);
  await select(page, made.joined);
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(async () => (await stepsOf(page, made.id)).length).toBe(3);
  const pasted = (await stepsOf(page, made.id)).find((s) => s.id !== made.joined && s.id !== made.keyed)!.id;
  await expect.poll(async () => (await layoutOf(page, made.id)).steps[pasted]).toBeDefined();
  const at = (await placesOf(page))[pasted];
  // The copy stands so near the join that the row under the join is taken.
  expect(at.x).toBeLessThan(288 + 144);
  expect(at.y).toBeLessThan(328);
  // The join covers its middle; the lower right corner is free.
  await atRest(page);
  const box = (await tile(page, pasted).boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.9, box.y + box.height * 0.9);
  for (let i = 0; i < 48; i++) await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await layoutOf(page, made.id)).steps[pasted].y).toBeGreaterThan(328 + 144);

  await select(page, `src:${made.bikes}`);
  const pane = page.locator("[data-canvas-pane]");
  await pane.getByRole("tab", { name: /^Tools/ }).click();
  await pane.getByRole("button", { name: "Add Buffer" }).click();
  await expect.poll(async () => (await stepsOf(page, made.id)).length).toBe(4);
  const known = [made.joined, made.keyed, pasted];
  const added = (await stepsOf(page, made.id)).find((s) => !known.includes(s.id))!.id;
  await expect.poll(async () => (await layoutOf(page, made.id)).steps[added]).toEqual({ x: 288, y: 328 });
});
