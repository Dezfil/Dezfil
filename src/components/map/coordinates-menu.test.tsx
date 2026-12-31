import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as maplibregl from "@/lib/maplibre";
import { formatCoords, formatReaderPlace } from "@/lib/map-status";
import { HostElement, HostEvent } from "../testing/dom-host";
import { mountForm } from "../testing/field-host";
import { useCoordinatesMenu, type WritePlace } from "./coordinates-menu";

/** The menu of one place on the map: which numbers it offers, how each
 * surface writes them, and what it says where the page may not copy. The
 * gestures and the clipboard are held by the browser suite. */

let page: ReturnType<typeof mountForm>;
let handlers: Record<string, (event?: unknown) => void>;
/** The host lays nothing out: every box is this one. */
const laidOut = HostElement.prototype as unknown as { getBoundingClientRect?: () => object };
const write = vi.fn<(text: string) => Promise<void>>();
beforeEach(() => {
  page = mountForm();
  handlers = {};
  write.mockReset().mockResolvedValue(undefined);
  laidOut.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 70 });
  Object.assign(window, { innerWidth: 1280, innerHeight: 800 });
  vi.stubGlobal("navigator", { clipboard: { writeText: write } });
});
afterEach(() => { page.unmount(); delete laidOut.getBoundingClientRect; vi.unstubAllGlobals(); });

function Canvas({ writePlace }: { writePlace?: WritePlace }) {
  const map = useRef({
    on: (name: string, handler: () => void) => { handlers[name] = handler; },
    off: (name: string) => { delete handlers[name]; },
    getContainer: () => page.main,
    unproject: ([x, y]: [number, number]) => ({ lng: x / 10, lat: y / 10 }),
  } as unknown as maplibregl.Map);
  return <>{useCoordinatesMenu(map, writePlace)}</>;
}
const HERE = { lng: 13.404954, lat: 52.520008 };
const ask = async () => {
  handlers.contextmenu({ lngLat: HERE, originalEvent: { clientX: 40, clientY: 60 } });
  await page.settle();
};
const menu = () => page.all("div").find((element) => element.getAttribute("role") === "menu");

describe("the menu of a place", () => {
  it.each<[string, WritePlace, string]>([["the builder", formatCoords, "13.40495, 52.52001"], ["a published page", formatReaderPlace, "52.52001, 13.40495"]])(
    "offers its coordinates as %s writes them, and copies those", async (_surface, writePlace, text) => {
      await page.render(<Canvas writePlace={writePlace} />);
      await ask();
      expect(menu()?.textContent).toBe(`${text}Copy coordinates`);
      await page.press(page.button("Copy coordinates"));
      await page.settle();
      expect(write).toHaveBeenCalledWith(text);
      expect(menu()?.textContent).toContain("Copied");
    });

  it("goes when the map moves", async () => {
    await page.render(<Canvas writePlace={formatCoords} />);
    await ask();
    handlers.movestart();
    await page.settle();
    expect(menu()).toBeUndefined();
  });

  it("goes with Tab, which leaves it, and with Escape, and with no other key", async () => {
    await page.render(<Canvas writePlace={formatCoords} />);
    const press = async (key: string) => {
      page.button("Copy coordinates").dispatchEvent(Object.assign(new HostEvent("keydown", { bubbles: true, cancelable: true }), { key }));
      await page.settle();
    };
    for (const key of ["Tab", "Escape"]) {
      await ask();
      await press("ArrowDown");
      expect(menu()).toBeDefined();
      await press(key);
      expect(menu()).toBeUndefined();
    }
  });

  it("asks the browser once more over plain http, and else leaves the numbers selected", async () => {
    write.mockRejectedValue(new Error("no clipboard"));
    const selected = vi.fn(), command = vi.fn(() => false);
    Object.assign(page.document, { execCommand: command });
    Object.assign(window, { getSelection: () => ({ selectAllChildren: selected }) });
    await page.render(<Canvas writePlace={formatCoords} />);
    await ask();
    await page.press(page.button("Copy coordinates"));
    await page.settle();
    expect([command.mock.calls, (selected.mock.calls[0][0] as { textContent: string }).textContent]).toEqual([[["copy"]], "13.40495, 52.52001"]);
    expect(menu()?.textContent).toContain("The numbers are selected: copy them yourself.");
  });

  describe("while a shape is drawn, on a touch screen", () => {
    const HELD = 560;
    const wait = async (ms: number) => { await new Promise((done) => setTimeout(done, ms)); await page.settle(); };
    let drawing: HostElement;
    let heard: string[];
    beforeEach(async () => {
      vi.stubGlobal("Event", HostEvent);
      await page.render(<><Canvas writePlace={formatCoords} /><svg data-armed="" /></>);
      drawing = page.one("svg[data-armed]");
      heard = [];
      for (const type of ["pointercancel", "pointermove", "pointerup", "click"]) page.document.addEventListener(type, () => { heard.push(type); });
    });
    const tell = (type: string, ...fingers: [number, number][]) => {
      const event = Object.assign(new HostEvent(type, { bubbles: true, cancelable: true }), { touches: fingers.map(([clientX, clientY]) => ({ clientX, clientY })) });
      drawing.dispatchEvent(event);
      return event;
    };

    it("comes with a finger that is held, and takes the press from the drawing", async () => {
      tell("touchstart", [134, 525]);
      await wait(HELD);
      expect(menu()?.textContent).toBe("13.40000, 52.50000Copy coordinates");
      // What the held finger does from now on is not drawn.
      for (const type of ["pointermove", "pointerup", "click"]) tell(type);
      expect(heard).toEqual(["pointercancel"]);
      expect(menu()).toBeDefined();
    });

    it.each<[string, () => void]>([
      ["moves", () => tell("touchmove", [144, 525])],
      ["leaves", () => tell("touchend")],
      ["is taken away", () => tell("touchcancel")],
      ["gets a second one beside it", () => tell("touchstart", [134, 525], [200, 525])],
    ])("does not come where the finger %s", async (_what, happens) => {
      tell("touchstart", [134, 525]);
      await wait(100);
      happens();
      await wait(HELD);
      expect(menu()).toBeUndefined();
      expect(heard).toEqual([]);
    });

    it("comes once where the browser tells of the long press as well", async () => {
      tell("touchstart", [134, 525]);
      await wait(100);
      const told = Object.assign(new HostEvent("contextmenu", { bubbles: true, cancelable: true }), { clientX: 134, clientY: 525 });
      drawing.dispatchEvent(told);
      await page.settle();
      expect([told.defaultPrevented, menu()]).toEqual([true, undefined]);
      await wait(HELD);
      expect(menu()).toBeDefined();
    });
  });

  it("is not there on a surface that keeps its coordinates to itself", async () => {
    await page.render(<Canvas />);
    expect(handlers.contextmenu).toBeUndefined();
  });
});
