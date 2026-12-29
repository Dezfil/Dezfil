import { describe, expect, it, vi } from "vitest";
import { attachCanvasOverlay } from "./canvas-overlay";
import type { PointerContext } from "./canvas-pointer";

const mocks = vi.hoisted(() => ({
  overlay: { setProps: vi.fn() },
  create: vi.fn(),
  handlers: { onHover: vi.fn(), onClick: vi.fn() },
  capture: vi.fn(),
}));
vi.mock("@deck.gl/maplibre", () => ({
  MapLibreOverlay: class {
    constructor(options: unknown) {
      mocks.create(options);
      return mocks.overlay;
    }
  },
}));
vi.mock("./canvas-pointer", () => ({ pointerHandlers: () => mocks.handlers }));
vi.mock("./capture", () => ({ wireCaptureHandles: mocks.capture }));

describe("canvas overlay lifetime", () => {
  it("mounts a separate picking canvas before exposing capture and readiness", () => {
    const order: string[] = [];
    const instance = { addControl: vi.fn(() => order.push("mount")), on: vi.fn() };
    const capture = {
      fallbackColor: () => "#ffffff",
      deckLayers: () => [],
      expectedLayerCount: () => 2,
      onReadiness: vi.fn(),
    };
    mocks.capture.mockImplementationOnce(() => {
      order.push("capture");
      return () => {};
    });
    const mounted = attachCanvasOverlay({ instance } as unknown as PointerContext, capture);
    expect(order).toEqual(["mount", "capture"]);
    expect(mocks.create).toHaveBeenLastCalledWith({
      interleaved: false, layers: [], ...mocks.handlers,
      deviceProps: { waitForPageLoad: false },
    });
    expect(instance.addControl).toHaveBeenCalledWith(mounted.overlay);
    expect(mounted.overlay).toBe(mocks.overlay);
    expect(mocks.capture).toHaveBeenLastCalledWith({ ...capture, instance, overlay: mounted.overlay });
  });

  it("withdraws the export capture before stopping readiness polling", () => {
    const order: string[] = [];
    mocks.capture.mockReturnValueOnce(() => order.push("stop readiness"));
    const mounted = attachCanvasOverlay({
      instance: { addControl: vi.fn(), on: vi.fn(), off: vi.fn() },
    } as unknown as PointerContext, {
      fallbackColor: () => "#ffffff", deckLayers: () => [],
      onCaptureHandle: (handle) => { if (handle === null) order.push("clear capture"); },
    });
    mounted.dispose();
    expect(order).toEqual(["clear capture", "stop readiness"]);
  });

  it("ends the hover after deck's own answer to a pointer that leaves, as long as it is mounted", () => {
    const heard: [string, () => void][] = [];
    const instance = {
      addControl: vi.fn(() => heard.push(["mouseout", () => {}])),
      on: (type: string, listener: () => void) => heard.push([type, listener]),
      off: (type: string, listener: () => void) => heard.splice(heard.findIndex(([, one]) => one === listener), 1),
    };
    const pointed = vi.fn();
    Object.assign(mocks.overlay, { _deck: { _onPointerMove: pointed } });
    mocks.capture.mockReturnValueOnce(() => {});
    const mounted = attachCanvasOverlay({ instance } as unknown as PointerContext, { fallbackColor: () => "#ffffff", deckLayers: () => [] });
    expect(heard.map(([type]) => type)).toEqual(["mouseout", "mouseout"]);
    heard[1][1]();
    expect(pointed).toHaveBeenCalledOnce();
    mounted.dispose();
    expect(heard).toHaveLength(1);
  });
});
