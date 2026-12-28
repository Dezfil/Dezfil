import { expect, it, vi } from "vitest";
import { DISTRICTS, RACKS, RACKS_ARRANGED, buffer, graphOf, layoutOf, note } from "./canvas-fixtures";
import { HookHarness } from "./hook-harness";
import { initialPositions } from "./placement";
import { useOpeningNodes } from "./use-opening-nodes";

vi.mock("react", async (original) => ({ ...(await original<object>()), ...(await import("./hook-harness")).hookReact }));
vi.mock("./placement", async (original) => {
  const real = await original<typeof import("./placement")>();
  return { ...real, initialPositions: vi.fn(real.initialPositions) };
});

it("works out where the tiles open once, whatever the workflow changes to afterwards", () => {
  const layout = layoutOf(RACKS_ARRANGED, [note()]);
  let graph = graphOf(RACKS);
  const canvas = new HookHarness(() => useOpeningNodes(graph, layout));
  const [opened] = canvas.value;
  // The notes come first: they lie under the tiles.
  expect(opened.map((n) => n.type)).toEqual(["note", "source", "source", "source", "badge", "badge"]);
  expect(opened.find((n) => n.id === DISTRICTS)!.position).toEqual(RACKS_ARRANGED[DISTRICTS]);
  for (const id of ["more", "still_more"]) {
    graph = graphOf([...RACKS, buffer(id, "keyed")]);
    canvas.render();
  }
  expect(canvas.value[0]).toBe(opened);
  expect(vi.mocked(initialPositions)).toHaveBeenCalledTimes(1);
});
