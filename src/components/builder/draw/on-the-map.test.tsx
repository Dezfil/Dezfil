import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CameraHandle } from "../../map/camera-handle";
import { MapPopup } from "../../map/MapPopup";
import { HostElement, HostEvent, installDomHost } from "../../testing/dom-host";
import { armDrawTool, openDraw, resetDraw, type DrawTool } from "./draw-mode";
import { setDraft, theDraft } from "./draft";
import { DrawOverlay } from "./DrawOverlay";

/**
 * A pop-up and the marker of a search hang on the map, under the layer that
 * takes the clicks while a shape is drawn. A click on one of them is for it:
 * its button is pressed, and no shape is drawn that nobody could see.
 */

const camera = {
  project: ([x, y]: [number, number]) => ({ x, y }),
  unproject: ({ x, y }: { x: number; y: number }) => [x, y],
  onCameraMove: () => () => {},
} as unknown as CameraHandle;

let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>, page: HostElement;
const closed = vi.fn(), commit = vi.fn(async () => {});
beforeEach(async () => {
  host = installDomHost();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  Object.defineProperty(HostElement.prototype, "getBoundingClientRect", { configurable: true, value: () => ({ left: 0, top: 0 }) });
  Object.defineProperty(HostElement.prototype, "setPointerCapture", { configurable: true, value: () => {} });
  page = host.document.createElement("div");
  host.document.body.appendChild(page);
  root = createRoot(page as unknown as Element);
  await act(async () => root.render(<>
    <MapPopup pinned={{ x: 50, y: 50, card: { layer: "Harbours", title: "Kiel", rows: [] } } as never} onClose={closed} />
    <DrawOverlay camera={camera} commit={commit} selectedGeometry={null} onMoveVertex={async () => {}} />
  </>));
});
afterEach(() => {
  act(() => { resetDraw(); setDraft(null); root.unmount(); });
  for (const name of ["getBoundingClientRect", "setPointerCapture"]) delete (HostElement.prototype as unknown as Record<string, unknown>)[name];
  host.uninstall(); vi.unstubAllGlobals(); vi.clearAllMocks();
});

const overlay = () => page.querySelector("svg[data-armed]")!;
const popup = () => page.querySelector('[role="group"]')!;
const arm = (tool: DrawTool) => act(async () => { openDraw(); armDrawTool(tool); });
/** What the browser finds at the place, the drawing layer first. */
const over = (...under: HostElement[]) => { host.document.elementsFromPoint = () => [overlay(), ...under]; };
const at = (type: string) => act(async () => {
  overlay().dispatchEvent(Object.assign(new HostEvent(type, { bubbles: true, cancelable: true }), { clientX: 50, clientY: 40, button: 0, pointerId: 1 }));
});

it("presses the button of a pop-up under it, and draws nothing there", async () => {
  await arm("point");
  over(popup().querySelector("button")!, popup());
  await at("pointerdown"); await at("click");
  expect(closed).toHaveBeenCalledOnce();
  expect(commit).not.toHaveBeenCalled();
});

it("does not press it with a shape that was dragged there from beside it", async () => {
  await arm("rectangle");
  over();
  await at("pointerdown");
  over(popup().querySelector("button")!, popup());
  await at("click");
  expect(closed).not.toHaveBeenCalled();
});

it("draws nothing under its words either, with any tool", async () => {
  await arm("point");
  over(popup().querySelector("p")!, popup());
  await at("pointerdown"); await at("click");
  await arm("line");
  await at("pointerdown"); await at("click"); await at("dblclick");
  await arm("rectangle");
  await at("pointerdown");
  expect(theDraft()).toBeNull();
  expect(commit).not.toHaveBeenCalled();
  expect(closed).not.toHaveBeenCalled();
});

it("draws beside it as anywhere on the map", async () => {
  await arm("point");
  over();
  await at("click");
  expect(commit).toHaveBeenCalledWith({ kind: "point", geometry: { type: "Point", coordinates: [50, 40] } });
  await arm("rectangle");
  await at("pointerdown");
  expect(theDraft()).not.toBeNull();
});
