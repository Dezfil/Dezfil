import { expect, it, vi } from "vitest";
import { layoutOf, note } from "./canvas-fixtures";
import { HookHarness } from "./hook-harness";
import type { LayoutRead } from "./placement";
import { useCanvasNotes } from "./use-canvas-notes";

vi.mock("react", async (original) => ({ ...(await original<object>()), ...(await import("./hook-harness")).hookReact }));

const nothing = () => undefined;

it("keeps a note whose save failed when a read brings only new places", () => {
  let layout: LayoutRead = layoutOf({}, [note()]);
  const canvas = new HookHarness(() =>
    useCanvasNotes({
      layout,
      flow: { getZoom: () => 1, setCenter: nothing, screenToFlowPosition: (p) => p },
      write: nothing,
      say: nothing,
      hush: nothing,
      deselect: nothing,
      focusCanvas: nothing,
      focusTool: nothing,
      focusNote: nothing,
      freeRect: () => null,
      writesPending: () => false,
    }),
  );
  const typed = [{ ...note(), text: "Typed, and not saved yet" }];
  canvas.value.apply(typed);
  layout = { ...layout, steps: { ...layout.steps, far: { x: 640, y: 480 } } };
  canvas.render();
  expect(canvas.value.notes).toEqual(typed);
  // A read with other notes is still followed.
  layout = { ...layout, notes: [{ ...note(), text: "Theirs" }] };
  canvas.render();
  expect(canvas.value.notes).toEqual(layout.notes);
});
