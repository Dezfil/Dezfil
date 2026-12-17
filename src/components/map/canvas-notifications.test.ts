import { describe, expect, it, vi } from "vitest";
import type * as maplibregl from "@/lib/maplibre";
import { attachCanvasMotion } from "./canvas-notifications";

function motion(zoom: number) {
  const handlers = new Map<string, Set<() => void>>();
  const live = { zoom };
  const target = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
  const map = {
    getZoom: () => live.zoom,
    getCanvas: () => ({ style: { cursor: "" } }),
    getCanvasContainer: () => ({ ...target, ownerDocument: target }),
    on: (name: string, callback: () => void) => {
      if (!handlers.has(name)) handlers.set(name, new Set());
      handlers.get(name)!.add(callback);
    },
    off: (name: string, callback: () => void) => { handlers.get(name)?.delete(callback); },
  };
  const clusterZoom = { current: 0 };
  const setClusterZoom = vi.fn();
  const attached = attachCanvasMotion(map as unknown as maplibregl.Map, { current: 1 }, clusterZoom, setClusterZoom);
  const fire = (name: string) => handlers.get(name)?.forEach(callback => callback());
  return { live, fire, setClusterZoom, handlers, dispose: attached.dispose };
}

describe("canvas motion", () => {
  it("re-forms clusters when a resize raises the zoom without a zoom event", () => {
    const m = motion(0.49);
    expect(m.setClusterZoom).not.toHaveBeenCalled();
    // A taller canvas lifts the floor inside the resize itself, from 0.49
    // to 1.45 at 720 to 1400px; MapLibre fires no zoom event for it.
    m.live.zoom = 1.45;
    m.fire("resize");
    expect(m.setClusterZoom).toHaveBeenLastCalledWith(1);
    m.dispose();
    expect([...m.handlers.values()].every(set => set.size === 0)).toBe(true);
  });
});
