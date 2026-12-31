import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HostElement, installDomHost } from "../../testing/dom-host";
import { usePictureFaults } from "./picture-faults";

/** The parts of an image as they are drawn in its preview, which shows it at
 * half its size, and what is said of them. The host has no layout, so each
 * part carries the box a browser would give it. */

type Host = { getBoundingClientRect?: () => object; offsetWidth?: number; offsetHeight?: number };
const proto = HostElement.prototype as unknown as Host;
let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>;
let frames: (() => void)[], resized: () => void;

beforeEach(() => {
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => frames.push(run));
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal("ResizeObserver", class { constructor(heard: () => void) { resized = heard; } observe() {} disconnect() {} });
  Object.defineProperty(proto, "offsetWidth", { configurable: true, get(this: HostElement) { return Number(this.getAttribute("data-w")) * 2; } });
  Object.defineProperty(proto, "offsetHeight", { configurable: true, get(this: HostElement) { return Number(this.getAttribute("data-h")) * 2; } });
  proto.getBoundingClientRect = function (this: HostElement) {
    const [left, top, width, height] = ["x", "y", "w", "h"].map((name) => Number(this.getAttribute(`data-${name}`) ?? 0));
    return { left: left + 100, top: top + 50, width, height, right: left + width + 100, bottom: top + height + 50 };
  } as never;
  host = installDomHost();
  root = createRoot(host.document.body as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  vi.unstubAllGlobals();
  delete proto.getBoundingClientRect; delete proto.offsetWidth; delete proto.offsetHeight;
});

const at = (x: number, y: number, w: number, h: number) => ({ "data-x": x, "data-y": y, "data-w": w, "data-h": h });
interface Shown { legend?: ReturnType<typeof at>; docked?: ReturnType<typeof at>; title?: ReturnType<typeof at>; stack?: ReturnType<typeof at> }
function Picture({ legend, docked, title, stack = at(280, 8, 112, 200), onFaults }: Shown & { onFaults?: (faults: string[]) => void }) {
  const [picture, setPicture] = useState<HTMLDivElement | null>(null);
  usePictureFaults(picture, onFaults);
  return (
    <div ref={setPicture} {...at(0, 0, 400, 300)}>
      <aside data-widget-rail="" {...at(280, 8, 112, 288)}>
        <div data-widget-stack="" {...stack}><div {...at(280, 8, 112, 90)} /><div {...at(280, 108, 112, 100)} /></div>
        {docked && <div data-picture-part="legend" {...docked} />}
      </aside>
      {title && <div data-picture-part="title" {...title} />}
      {legend && <div data-picture-part="legend" {...legend} />}
      <div data-picture-part="credit" {...at(300, 284, 90, 8)} />
    </div>
  );
}
const told = vi.fn();
const settle = () => act(() => { for (const run of frames.splice(0)) run(); });
const show = (shown: Shown, onFaults: ((faults: string[]) => void) | undefined = told) => { act(() => root.render(<Picture {...shown} onFaults={onFaults} />)); settle(); };

it("names the parts that lie on each other, says it once, and takes it back when they no longer do", () => {
  told.mockReset();
  show({});
  expect(told).not.toHaveBeenCalled();
  show({ legend: at(6, 150, 300, 140), title: at(6, 6, 290, 14) });
  expect(told.mock.calls).toEqual([[["The legend covers the widgets.", "The title covers the first widget.", "The credit lies on the legend."]]]);
  show({ legend: at(6, 150, 300, 140), title: at(6, 6, 290, 14) });
  act(() => resized());
  settle();
  expect(told).toHaveBeenCalledTimes(1);
  show({ legend: at(6, 200, 100, 90) });
  expect(told.mock.lastCall).toEqual([[]]);
});

it("says when the widgets above a legend at the foot of their column are cut", () => {
  told.mockReset();
  show({ docked: at(280, 160, 112, 130), stack: at(280, 8, 112, 147) });
  expect(told.mock.calls).toEqual([[["The widgets run out of the picture.", "The credit lies on the legend."]]]);
});

it("says when a legend is higher than the column it stands in", () => {
  told.mockReset();
  show({ docked: at(280, 8, 112, 290), stack: at(280, 303, 112, 200) });
  expect(told.mock.lastCall![0]).toContain("The legend runs out of the picture.");
});

it("gives the credit a ground of its own only while it lies on another part, also where nobody is told", () => {
  const plated = () => host.document.querySelector('[data-picture-part="credit"]')!.hasAttribute("data-on-part");
  show({ stack: at(280, 8, 112, 200) }, undefined);
  expect(plated()).toBe(false);
  show({ legend: at(6, 150, 300, 140) }, undefined);
  expect(plated()).toBe(true);
  show({ title: at(6, 6, 290, 14) }, undefined);
  expect(plated()).toBe(false);
});

it("gives the credit its ground in the frame that brought the part, before an image is taken of it", () => {
  show({}, undefined);
  act(() => root.render(<Picture legend={at(6, 150, 300, 140)} onFaults={undefined} />));
  frames = [];
  act(() => resized());
  expect(host.document.querySelector('[data-picture-part="credit"]')!.hasAttribute("data-on-part")).toBe(true);
});
