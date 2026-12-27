import { describe, expect, it, vi } from "vitest";
import type * as maplibregl from "maplibre-gl";
import { cameraHandle } from "./camera-handle";

function mapStub(read: {
  lng: number;
  lat: number;
  zoom: number;
  pitch: number;
  bearing: number;
}): maplibregl.Map {
  return {
    getCenter: () => ({ lng: read.lng, lat: read.lat }),
    getZoom: () => read.zoom,
    getPitch: () => read.pitch,
    getBearing: () => read.bearing,
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    jumpTo: vi.fn(),
    easeTo: vi.fn(),
    on: vi.fn(),
  } as unknown as maplibregl.Map;
}

describe("the imperative camera handle", () => {
  it("reads the camera MapLibre is drawing, not a settled copy", () => {
    const live = {
      lng: 13.4,
      lat: 52.5,
      zoom: 23,
      pitch: 15,
      bearing: -12,
    };
    const handle = cameraHandle(mapStub(live), () => ({}));

    expect(handle.currentViewport()).toEqual(live);

    // A camera ease mutates MapLibre before its eventual moveend. The
    // getter observes that live value on every call, which is the seam
    // export availability and guarded opening depend on.
    live.zoom = 24;
    live.lng = 14;
    expect(handle.currentViewport()).toEqual({ ...live });
  });

  it("tells a person's move from the page's own", () => {
    const opened = () => {
      const map = mapStub({ lng: 0, lat: 0, zoom: 4, pitch: 0, bearing: 0 });
      const handle = cameraHandle(map, () => ({}));
      const start = vi.mocked(map.on).mock.calls.find(([type]) => type === "movestart")![1] as unknown as (event: object) => void;
      return { handle, start };
    };
    const page = opened();
    // A new size and a panel's edge carry nothing with them.
    page.start({ type: "movestart" });
    expect(page.handle.moved()).toBe(false);
    for (const by of [{ originalEvent: {} }, { request: {} }]) {
      const { handle, start } = opened();
      start({ type: "movestart", ...by });
      expect(handle.moved()).toBe(true);
    }
    for (const press of ["zoomIn", "zoomOut", "resetNorth", "setPitch"] as const) {
      const { handle } = opened();
      handle[press](30);
      expect(handle.moved(), press).toBe(true);
    }
  });

  it("zooms and straightens about the middle of the map", () => {
    const map = mapStub({ lng: 0, lat: 0, zoom: 4, pitch: 0, bearing: 30 });
    const handle = cameraHandle(map, () => ({}));
    handle.zoomIn(); handle.zoomOut(); handle.resetNorth();
    expect(vi.mocked(map.zoomIn).mock.calls).toEqual([[]]);
    expect(vi.mocked(map.zoomOut).mock.calls).toEqual([[]]);
    expect(vi.mocked(map.easeTo).mock.calls).toEqual([[{ bearing: 0, pitch: 0, duration: 450 }]]);
  });

  it("zooms and straightens about the middle of what a page leaves open of it", () => {
    const map = {
      ...mapStub({ lng: 0, lat: 0, zoom: 4, pitch: 0, bearing: 30 }),
      zoomTo: vi.fn(),
      getContainer: () => ({ clientWidth: 400, clientHeight: 800 }),
      unproject: ([x, y]: [number, number]) => ({ lng: x, lat: y }),
    } as unknown as maplibregl.Map;
    const handle = cameraHandle(map, () => ({}), () => ({ top: 60, right: 0, bottom: 240, left: 100 }));
    handle.zoomIn(); handle.zoomOut(); handle.resetNorth();
    const around = { lng: 250, lat: 310 };
    expect(vi.mocked(map.zoomTo).mock.calls).toEqual([[5, { around }], [3, { around }]]);
    expect(vi.mocked(map.easeTo).mock.calls).toEqual([[{ bearing: 0, pitch: 0, duration: 450, around }]]);
  });

  it("stands at a camera at once, in the size the page has now", () => {
    const asked: string[] = [];
    const map = {
      ...mapStub({ lng: 0, lat: 0, zoom: 4, pitch: 0, bearing: 0 }),
      resize: () => { asked.push("resize"); },
      jumpTo: (to: unknown) => { asked.push(JSON.stringify(to)); },
    } as unknown as maplibregl.Map;
    cameraHandle(map, () => ({})).showView({ lng: 7, lat: 46, zoom: 8.5, pitch: 30, bearing: -20 });
    expect(asked).toEqual(["resize", JSON.stringify({ center: [7, 46], zoom: 8.5, pitch: 30, bearing: -20 })]);
  });

  it("stands there in the part of the page that is open, where it is told what covers the rest", () => {
    const asked: unknown[] = [];
    const map = {
      ...mapStub({ lng: 0, lat: 0, zoom: 4, pitch: 0, bearing: 0 }),
      resize: () => { asked.push("resize"); },
      setPadding: (padding: unknown) => { asked.push(padding); },
      jumpTo: (to: unknown) => { asked.push(to); },
    } as unknown as maplibregl.Map;
    const covered = { top: 62, right: 16, bottom: 14, left: 372 };
    cameraHandle(map, () => ({})).showView({ lng: 7, lat: 46, zoom: 8.5, pitch: 0, bearing: 0 }, covered);
    expect(asked).toEqual(["resize", covered, { center: [7, 46], zoom: 8.5, pitch: 0, bearing: 0 }]);
  });
});
