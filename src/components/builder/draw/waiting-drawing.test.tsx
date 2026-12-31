import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { metadataDb } from "@/lib/metadata/db";
import { drawnMap, type DrawnMap } from "@/lib/test-support/drawn-map";
import { drawingPage, type Beside, type DrawingPage } from "../../testing/drawing-page";
import type { HostElement } from "../../testing/dom-host";
import { useUnsavedMap } from "../unsaved/marks";
import { MapStateCards } from "../unsaved/MapStateCards";
import { closeDraw, drawState, finishDraw, setDrawSelection } from "./draw-mode";

/**
 * Drawing on a map that waits for a reload, over the shipped routes and the
 * real store. Shapes are stored past the map's own order of changes, and the
 * server asks no version of them: that nothing of them goes out is the page's
 * to keep. What was drawn stays on it. The finished shapes go on to the map
 * that a reload brings, and are named as lost only where none brings it back.
 */

let on: DrawnMap, page: DrawingPage;
beforeEach(async () => { on = await drawnMap(); page = await drawingPage("ada", on.mapId); });
afterEach(async () => { page.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); await on.close(); });

const WAITS = "Reload the map to change it. bob saved a newer version of this map.";
const drawn = () => page.shown.draw.session.session!;
const draw = async (tool: Parameters<DrawingPage["tool"]>[0], ...at: [number, number][]) => {
  await page.do(() => page.tool(tool));
  for (const place of at) await page.do(() => page.click(place));
};
/** Bob saves a newer version, and Ada's next save is refused. */
const overtaken = async () => {
  expect((await on.rename("bob", "Theirs")).status).toBe(200);
  await page.do(() => { void page.shown.mutations.patchMap({ name: "Mine" }); });
  expect(page.shown.mutations.sequence.stale).toBe(true);
  page.sent.length = 0;
};
const written = () => page.sent.filter((line) => !line.startsWith("GET "));
/** How many finished shapes a reload saves. */
const kept = () => page.shown.unsaved.shapes;
/** What the question before a reload says is lost of the drawing. */
const drawing = () => page.shown.unsaved.changes.filter(({ id }) => id === "drawing").map(({ name, facts }) => [name, ...facts]);
const named = (words: string) => page.all("button").find((button) => button.textContent === words)!;
const handles = () => page.all('[role="button"]').filter((one) => one.getAttribute("aria-label")?.startsWith("Move vertex"));
/** The map's own cards, as the builder puts them over its stage. */
function Cards({ mutations }: Beside) {
  return <MapStateCards mapId={on.mapId} mutations={mutations} states={{ unsaved: useUnsavedMap(), askLater: () => {} }} />;
}
const card = () => page.all("[data-stale-recovery]")[0];
const off = (button: HostElement) => [button.hasAttribute("disabled"), button.getAttribute("data-hint")];

describe("a shape that is stored", () => {
  const picked = async () => {
    await draw("polygon", [10, 10], [20, 10], [20, 20]);
    await page.do(() => page.key("Enter"));
    const { table: sketch, tableId } = drawn(), [shape] = await on.shapes("ada", sketch);
    await page.do(() => { closeDraw(); setDrawSelection({ layerId: page.shown.map!.layers[0].id, table: sketch, tableId, featureId: shape.id, kind: "polygon" }); });
    expect(handles().length).toBe(3);
    return { sketch, stored: [shape] };
  };

  it("is neither deleted by the keys or the button, nor has it handles to move", async () => {
    const { sketch, stored } = await picked();
    expect(off(named("Delete"))).toEqual([false, null]);
    await overtaken();
    expect(handles().length).toBe(0);
    expect(off(named("Delete"))).toEqual([true, WAITS]);
    for (const press of ["Delete", "Backspace"]) await page.do(() => page.key(press));
    expect(written()).toEqual([]);
    expect(await on.shapes("ada", sketch)).toEqual(stored);
    // It is still picked, and can be let go.
    await page.do(() => named("Done").click());
    expect(drawState().selected).toBeNull();
    expect(drawing()).toEqual([]);
  });

  it("stays as it is where its change still waited for its turn, and the page says why", async () => {
    const { sketch, stored } = await picked();
    const selection = drawState().selected!;
    await overtaken();
    await page.do(() => { void page.shown.draw.session.deleteFeature(selection); void page.shown.draw.moveVertex(selection, 1, [25, 5]); });
    expect(written()).toEqual([]);
    expect(await on.shapes("ada", sketch)).toEqual(stored);
    expect(page.said.slice(-2)).toEqual(Array(2).fill("This item has changed. Reload it before trying again."));
  });
});

describe("a shape that is not stored", () => {
  /** Ada draws a first shape, and renames the map while Bob does. */
  const refused = async () => {
    await page.do(() => page.tool("point"));
    const first = page.hold(`POST /api/maps/${on.mapId}/sketches`, "before");
    await page.act(() => page.click([10, 10]));
    await first.met;
    expect((await on.rename("bob", "Theirs")).status).toBe(200);
    await page.act(() => { void page.shown.mutations.patchMap({ name: "Mine" }); });
    first.go();
    await page.settle();
    expect(page.shown.mutations.sequence.stale).toBe(true);
  };

  it("stays on the map where the save of the first one was refused, and the tools are off", async () => {
    await refused();
    expect(page.all("[data-waiting]").length).toBe(1);
    expect([kept(), drawing()]).toEqual([1, []]);
    expect(page.all("svg[data-armed]").length).toBe(0);
    const tools = page.all('[role="toolbar"]')[0].querySelectorAll("button").filter((one) => one.getAttribute("aria-label"));
    expect(tools.length).toBe(8);
    for (const tool of tools) expect([tool.hasAttribute("disabled"), tool.getAttribute("aria-pressed"), tool.getAttribute("aria-label")!.endsWith(`: ${WAITS}`)]).toEqual([true, "false", true]);
    expect(page.all("[data-draw-bar]")[0].querySelector('[role="status"]')!.textContent).toBe(`Draw ${WAITS}`);
    expect(page.shown.map!.layers).toHaveLength(0);
  });

  it("stays on the map where the map stopped taking changes before its turn came", async () => {
    await draw("point", [10, 10]);
    const { table: sketch, tableId } = drawn();
    const first = page.hold(`POST /api/sketches/${tableId}/features`, "before");
    await page.act(() => { page.click([20, 20]); page.click([30, 30]); });
    await first.met;
    expect((await on.rename("bob", "Theirs")).status).toBe(200);
    await page.act(() => { void page.shown.mutations.patchMap({ name: "Mine" }); });
    await page.settle(1);
    expect(page.shown.mutations.sequence.stale).toBe(true);
    page.sent.length = 0;
    first.go();
    await page.settle();
    // The one that was on its way is stored, and the one behind it is not sent.
    expect(await on.shapes("ada", sketch)).toHaveLength(2);
    expect(written()).toEqual([]);
    expect(page.all("[data-waiting]").length).toBe(1);
    expect([kept(), drawing()]).toEqual([1, []]);
  });

  it("is saved by the reload that the map's own card offers, which asks nothing about it", async () => {
    page.close();
    page = await drawingPage("ada", on.mapId, Cards);
    await refused();
    expect(card().textContent).toContain("Your new name for it is not saved. The shape you drew is saved when you reload.");
    // Nothing goes out before that, so no other card offers to try.
    expect([page.notSaved(), named("Try again")]).toEqual([null, undefined]);
    await page.do(() => named("Reload…").click());
    expect(card().querySelectorAll("li").map((line) => line.textContent)).toEqual(["Map nameRenamed to “Mine”. Copy name"]);
    await page.do(() => named("Drop my changes and reload").click());
    await page.recover();
    expect([page.shown.map!.name, page.shown.map!.layers.length, kept(), page.all("[data-waiting]").length]).toEqual(["Theirs", 1, 0, 0]);
    expect(await on.shapes("ada", page.shown.map!.layers[0].sql.split(" ").at(-1)!)).toHaveLength(1);
  });

  it("stops the page after a few tries where somebody else is faster every time, and is saved by the reload", async () => {
    const first = `POST /api/maps/${on.mapId}/sketches`;
    const stale = () => Response.json({ error: { code: "stale_revision", message: "This item has changed. Reload it before trying again." } }, { status: 409 });
    for (let turn = 0; turn < 20; turn += 1) page.answer(first, stale);
    await draw("point", [10, 10]);
    expect(written()).toEqual(Array(5).fill(first));
    expect([page.shown.mutations.sequence.stale, page.all("[data-waiting]").length, kept(), drawing()]).toEqual([true, 1, 1, []]);
    page.forget();
    await page.recover();
    expect([page.shown.map!.layers.length, kept()]).toEqual([1, 0]);
  });
});

describe("a shape that is not finished", () => {
  const begun = async () => { await draw("polygon", [10, 10], [20, 10], [20, 20]); await overtaken(); };
  const corners = () => page.overlay()?.querySelectorAll("circle").length ?? 0;

  it("stays through every key that would finish it, shorten it or drop it", async () => {
    await begun();
    expect(corners()).toBe(3);
    for (const press of ["Enter", "Backspace", "Delete", "Escape", "Escape"]) await page.do(() => page.key(press));
    for (const road of ["key", "button"] as const) await page.do(() => page.press[road]("undo"));
    expect([corners(), drawState().open]).toEqual([3, true]);
    expect(page.words("undo")).toBe("Undo is off until you reload: bob saved a newer version.");
    expect(page.historyButton("undo").hasAttribute("disabled")).toBe(true);
    expect(drawing()).toEqual([["Drawing", "An unfinished polygon."]]);
    expect(written()).toEqual([]);
  });

  it("leaves Escape to what else is open", async () => {
    await begun();
    const heard = vi.fn();
    window.addEventListener("keydown", heard);
    await page.do(() => page.key("Escape"));
    window.removeEventListener("keydown", heard);
    expect(heard).toHaveBeenCalledOnce();
    expect((heard.mock.calls[0][0] as Event).defaultPrevented).toBe(false);
  });

  it("stays on the map when the bar is closed, and leaves with the map", async () => {
    await begun();
    await page.do(() => finishDraw());
    expect([drawState().open, corners()]).toEqual([false, 3]);
    expect(drawing()).toEqual([["Drawing", "An unfinished polygon."]]);
    expect(written()).toEqual([]);
    await page.reload();
    expect([corners(), drawing()]).toEqual([0, []]);
  });

  it("is finished first where it is being dragged out, and then kept", async () => {
    await page.do(() => page.tool("rectangle"));
    const at = page.pointer;
    await page.do(() => { at("pointerdown", 10, 10); at("pointermove", 20, 20); });
    await overtaken();
    expect(drawing()).toEqual([["Drawing", "An unfinished rectangle."]]);
    await page.do(() => { at("pointermove", 40, 40); at("pointerup", 40, 40); });
    expect(page.all("[data-waiting]").length).toBe(1);
    expect([kept(), drawing()]).toEqual([1, []]);
    await page.do(() => { at("pointerdown", 50, 50); at("pointermove", 60, 60); at("pointerup", 60, 60); });
    expect([kept(), drawing()]).toEqual([1, []]);
    expect(written()).toEqual([]);
  });
});

describe("somebody who may only look by now", () => {
  const ENDED = "You can no longer edit this map.";
  /** Bob, an editor of the map, has drawn a point of his own on it. The
   * table stays his, and over the API he may go on changing it. */
  const demoted = async () => {
    page.close();
    page = await drawingPage("bob", on.mapId);
    await draw("point", [10, 10]);
    const { table: sketch, tableId } = drawn(), stored = await on.shapes("bob", sketch);
    expect(stored).toHaveLength(1);
    metadataDb().prepare("UPDATE project_people SET role = 'viewer' WHERE account_id = 'bob'").run();
    return { sketch, tableId, stored, tell: async () => {
      await page.do(() => { void page.shown.mutations.patchMap({ name: "Bob's" }); });
      expect(page.shown.mutations.sequence.halted?.kind).toBe("ended");
      page.sent.length = 0;
    } };
  };

  it("draws no more once the page says that the map cannot be edited, with the bar still open", async () => {
    const { sketch, stored, tell } = await demoted();
    expect(page.all("svg[data-armed]").length).toBe(1);
    await tell();
    expect(page.all("svg[data-armed]").length).toBe(0);
    await page.do(() => { page.pointer("pointerdown", 20, 20); page.pointer("click", 20, 20); page.pointer("click", 30, 30); });
    const tools = page.all('[role="toolbar"]')[0].querySelectorAll("button").filter((one) => one.getAttribute("aria-label"));
    expect(tools.map((one) => [one.hasAttribute("disabled"), one.getAttribute("aria-label")!.endsWith(`: ${ENDED}`)])).toEqual(Array(8).fill([true, true]));
    expect(page.all("[data-draw-bar]")[0].textContent).toContain(ENDED);
    expect(written()).toEqual([]);
    expect(await on.shapes("bob", sketch)).toEqual(stored);
  });

  it("neither deletes nor moves a shape picked before, by the keys or the handles", async () => {
    const { sketch, tableId, stored, tell } = await demoted();
    await page.do(() => { closeDraw(); setDrawSelection({ layerId: page.shown.map!.layers[0].id, table: sketch, tableId, featureId: stored[0].id, kind: "point" }); });
    await tell();
    expect(off(named("Delete"))).toEqual([true, ENDED]);
    for (const press of ["Delete", "Backspace"]) await page.do(() => page.key(press));
    expect(written()).toEqual([]);
    expect(await on.shapes("bob", sketch)).toEqual(stored);
  });

  it("keeps the line that was begun, and names it", async () => {
    const { sketch, stored, tell } = await demoted();
    await draw("line", [20, 20], [30, 30]);
    await tell();
    for (const press of ["Enter", "Escape"]) await page.do(() => page.key(press));
    await page.do(() => finishDraw());
    expect(page.overlay()!.querySelectorAll("circle").length).toBe(2);
    expect(drawing()).toEqual([["Drawing", "An unfinished line."]]);
    expect(await on.shapes("bob", sketch)).toEqual(stored);
  });

  it("is told that the finished shape is lost, as no reload brings the map back to be changed", async () => {
    await demoted();
    page.close();
    page = await drawingPage("bob", on.mapId, Cards);
    await draw("point", [20, 20]);
    expect(page.shown.mutations.sequence.halted?.kind).toBe("ended");
    expect([page.all("[data-waiting]").length, kept(), drawing(), page.notSaved()]).toEqual([1, 0, [["Drawing", "1 shape."]], null]);
    expect(card().textContent).toContain(`${ENDED.slice(0, -1)}Your drawing is not saved. It is still here.`);
    await page.do(() => named("Reload…").click());
    expect(card().querySelectorAll("li").map((line) => line.textContent)).toEqual(["Drawing1 shape."]);
  });
});
