import { act, createElement, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FIT_PADDING, type FitPadding } from "@/lib/fit-camera";
import type { Bounds } from "@/lib/geo-bounds";
import { installDomHost } from "../testing/dom-host";
import { useCameraRequests } from "./use-camera-requests";

/**
 * A fit's margins. Nothing over the map: the same all round, more at the
 * foot under an open time strip. A page that says what its parts cover: that
 * and a little air, as it stands when the fit happens and not before.
 */

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

function canvas() {
  const host = installDomHost();
  const order: string[] = [];
  const map = {
    getBearing: () => 12, getPitch: () => 30,
    getContainer: () => ({ clientWidth: 390, clientHeight: 844, getBoundingClientRect: () => ({ bottom: 844 }) }),
    getPadding: () => EDGES,
    on: vi.fn(), off: vi.fn(), isMoving: () => true,
    resize: vi.fn(() => { order.push("resize"); }),
    fitBounds: vi.fn<(bounds: Bounds, options: { padding: unknown }) => void>(() => { order.push("fit"); }),
  };
  const covered: { current: FitPadding | null } = { current: null };
  function Canvas({ fitBounds, timelineOpen, page, fitMargin, stripTop }: { fitBounds: Bounds | null; timelineOpen: boolean; page: boolean; fitMargin?: number; stripTop?: number }) {
    const mapRef = useRef(map as never);
    useCameraRequests({ mapRef, fitBounds, flyTo: null, timelineOpen, covered: page ? covered : undefined, fitMargin,
      ...(stripTop === undefined ? { padding: undefined } : { padding: EDGES, timelineDock: { current: { getBoundingClientRect: () => ({ top: stripTop }) } as HTMLElement } }) });
    return null;
  }
  const at = host.document.createElement("div");
  host.document.body.appendChild(at);
  const root = createRoot(at as unknown as Element);
  cleanups.push(() => { act(() => root.unmount()); host.uninstall(); });
  const render = (props: { fitBounds: Bounds | null; timelineOpen?: boolean; page?: boolean; fitMargin?: number; stripTop?: number }) =>
    act(() => root.render(createElement(Canvas, { timelineOpen: false, page: false, ...props })));
  const padding = () => map.fitBounds.mock.lastCall?.[1].padding;
  return { map, covered, render, padding, order };
}
/** The view's own padding where a wide window has a header and panels. */
const EDGES: FitPadding = { top: 62, right: 14, bottom: 14, left: 438 };
const box = (): Bounds => [[79, 5], [82, 10]];

describe("a fit's margins", () => {
  it("are the same all round, and leave the foot to an open time strip", () => {
    const { render, padding, map } = canvas();
    render({ fitBounds: box() });
    expect(padding()).toBe(FIT_PADDING);
    render({ fitBounds: box(), timelineOpen: true });
    expect(padding()).toEqual({ top: FIT_PADDING, left: FIT_PADDING, right: FIT_PADDING, bottom: 150 });
    expect(map.resize).not.toHaveBeenCalled();
  });

  it("are the page's own where the usual ones take too much of the width", () => {
    const { render, padding } = canvas();
    render({ fitBounds: box(), fitMargin: 24 });
    expect(padding()).toBe(24);
    render({ fitBounds: box(), fitMargin: 24, timelineOpen: true });
    expect(padding()).toEqual({ top: 24, left: 24, right: 24, bottom: 150 });
  });

  it("clear the time strip where it stands: over the status pill, or lower", () => {
    const { render, padding } = canvas();
    // 60 pixels over the stage's foot, 112 high; the foot is the padding's.
    render({ fitBounds: box(), timelineOpen: true, stripTop: 844 - 14 - 60 - 112 });
    expect(padding()).toEqual({ top: FIT_PADDING, left: FIT_PADDING, right: FIT_PADDING, bottom: 60 + 112 + 22 });
    render({ fitBounds: box(), timelineOpen: true, stripTop: 844 - 14 - 16 - 112 });
    expect(padding()).toMatchObject({ bottom: 150 });
    // A strip that is not shown takes nothing.
    render({ fitBounds: box(), stripTop: 600 });
    expect(padding()).toBe(FIT_PADDING);
  });

  it("are what the page covers and a little air, in place of the time strip's", () => {
    const { render, padding, covered, order } = canvas();
    covered.current = { top: 56, right: 0, bottom: 246, left: 0 };
    render({ fitBounds: box(), timelineOpen: true, page: true });
    expect(padding()).toEqual({ top: 80, right: 24, bottom: 270, left: 24 });
    // The map reads its size first: a turned page may ask before it has.
    expect(order).toEqual(["resize", "fit"]);
  });

  it("follow the page at the next fit, and move nothing until then", () => {
    const { render, padding, covered, map } = canvas();
    const bounds = box();
    covered.current = { top: 56, right: 0, bottom: 246, left: 0 };
    render({ fitBounds: bounds, page: true });
    covered.current = { top: 56, right: 0, bottom: 98, left: 0 };
    render({ fitBounds: bounds, page: true });
    expect(map.fitBounds).toHaveBeenCalledTimes(1);
    render({ fitBounds: box(), page: true });
    expect(padding()).toMatchObject({ bottom: 122 });
  });

  it("are the plain ones on a page that covers nothing it needs to name", () => {
    const { render, padding } = canvas();
    render({ fitBounds: box(), page: true });
    expect(padding()).toBe(FIT_PADDING);
  });
});
