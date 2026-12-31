// The card's words for every operation that asks, as a page draws them: the
// question, the sentence under it and the button's own word come from the
// declarations, and each word is whole where the card is narrowest, in the
// pane and on a small phone. No action runs here: the requests are stand-ins.
// Answers and what they are bound to have route tests.
import { test, expect, type Page } from "@playwright/test";
import { buildTools } from "../src/lib/tools/tools";
import { createMap, routeHouse } from "./support";
import { card, openPane, pane } from "./assistant-turn-support";

const asking = buildTools().filter((tool) => tool.confirm || tool.confirmWhen);
const MESSAGE = "Please do what I asked";
const waiting = (tool: (typeof asking)[number], mapId: string) => {
  const { target, consequence, button } = tool.confirmation!;
  return { id: `action-${tool.name}`, runId: `run-${tool.name}`, tool: tool.name, args: { id: "exact-target" }, mapId, message: MESSAGE,
    confirmation: { target: target.replace("{target}", "Named target"), consequence, button } };
};
type Waiting = ReturnType<typeof waiting>;

/** Serve one waiting action to the page, and open its map as a person would. */
async function standIn(page: Page, now: () => Waiting) {
  await page.route("**/api/assistant", (route) => route.fulfill({ json: { enabled: true, provider: "scripted", model: "metadata-fixture", stepBudget: 16 } }));
  await page.route("**/api/assistant/pending", (route) => route.fulfill({ json: { pending: [now()] } }));
  await page.route("**/api/assistant/runs/*", (route) => {
    const shown = now();
    return route.request().url().endsWith(shown.runId)
      ? route.fulfill({ json: { id: shown.runId, state: "awaiting_confirmation", text: "Ready for your decision.", actions: [], incomplete: false, pending: shown } })
      : route.fulfill({ status: 404, json: { error: { code: "assistant_run_unavailable", message: "gone" } } });
  });
}
/** Whether any of the card's words is cut or pushed out of its button or its card. */
const cut = (page: Page) => card(page).evaluate((element) => {
  const outer = element.getBoundingClientRect();
  const out: string[] = [];
  for (const button of element.querySelectorAll("button")) {
    const range = document.createRange(); range.selectNodeContents(button);
    const words = range.getBoundingClientRect(), box = button.getBoundingClientRect();
    if (range.getClientRects().length !== 1) out.push(`${button.textContent}: on more than one line`);
    if (words.left < box.left - 0.5 || words.right > box.right + 0.5 || button.scrollWidth > button.clientWidth) out.push(`${button.textContent}: wider than its button`);
    if (box.left < outer.left - 0.5 || box.right > outer.right + 0.5) out.push(`${button.textContent}: outside the card`);
  }
  return out;
});

const PHONE = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
for (const [where, use] of [
  ["the pane at 1440px", { viewport: { width: 1440, height: 1000 } }],
  ["the pane at 1000px", { viewport: { width: 1000, height: 1000 } }],
  ["a phone 360px wide", { viewport: { width: 360, height: 740 }, ...PHONE }],
] as const) test.describe(where, () => {
  test.use(use);
  test("every operation that asks shows its question, its sentence and its own word, whole", async ({ page, context }) => {
    expect(asking).toHaveLength(48);
    await routeHouse(context, { basemapStyleStub: true });
    await page.goto("/maps");
    const map = await createMap(page, "Confirmation renderer fixture");
    let current = asking[0];
    await standIn(page, () => waiting(current, map));
    const width = page.viewportSize()!.width;
    const problems: string[] = [];
    for (const tool of asking) {
      current = tool;
      await page.goto(`/maps/${map}`);
      if (width < 600) await page.getByRole("button", { name: "Open assistant, an action is waiting", exact: true }).tap();
      else await openPane(page);
      const { confirmation } = waiting(tool, map);
      const group = pane(page).getByRole("group", { name: confirmation.target, exact: true });
      await expect(group).toBeVisible();
      // The one before was let go by the server and stands above as a finished turn.
      await expect(pane(page).locator("[data-live] [data-turn-message]")).toHaveText(MESSAGE);
      await expect(group.getByText(confirmation.consequence, { exact: true })).toBeVisible();
      await expect(group.getByRole("button")).toHaveText([confirmation.button, "Cancel"]);
      await expect(group).not.toContainText(tool.name);
      problems.push(...(await cut(page)).map((problem) => `${tool.name}: ${problem}`));
      const bounds = (await group.boundingBox())!;
      if (bounds.x < 0 || bounds.x + bounds.width > width) problems.push(`${tool.name}: the card leaves the window`);
    }
    expect(problems).toEqual([]);
  });
});
