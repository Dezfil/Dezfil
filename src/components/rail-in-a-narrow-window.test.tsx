import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RailShell } from "./RailShell";
import { useRailShift } from "./rail-mode";
import { HostElement, HostEvent } from "./testing/dom-host";
import { mountForm } from "./testing/field-host";

/**
 * The side menu in a window with no room for it beside the page. Whatever is
 * picked under Side menu, it is shut there, and its button opens it over the
 * page. The pick stays on the document, for a window made wide again.
 */

vi.mock("next/navigation", () => ({ usePathname: () => "/maps" }));

const SHIFT = 156;
let form: ReturnType<typeof mountForm>, width: number, listeners: Set<() => void>;
const matches = HostElement.prototype.matches;

const resized = async (to: number) => { width = to; await act(async () => { for (const tell of [...listeners]) tell(); }); };
const Shift = () => <b data-shift={useRailShift()} />;
const pick = (mode: string) => form.document.documentElement.setAttribute("data-look-rail", mode);
const show = () => form.render(<><RailShell className="rail"><a href="/data">Data</a></RailShell><Shift /><p data-page /></>);
const nav = () => form.one("nav");
const isOpen = () => nav().getAttribute("data-expanded") !== null;
const button = () => nav().querySelectorAll("button")[0];
const dispatch = (at: HostElement, type: string, more: object = {}) => act(async () => { at.dispatchEvent(Object.assign(new HostEvent(type, { bubbles: true, cancelable: true }), more)); });

beforeEach(() => {
  form = mountForm(); width = 390; listeners = new Set();
  // The host has no words for how the focus came.
  HostElement.prototype.matches = function (this: HostElement, selector: string) { return selector === ":focus-visible" || matches.call(this, selector); };
  vi.stubGlobal("MutationObserver", class { observe() {} disconnect() {} });
  Object.assign(form.document.defaultView!, {
    matchMedia: (query: string) => ({
      get matches() { return width <= Number(/max-width: (\d+)px/.exec(query)?.[1]); },
      addEventListener: (_: string, tell: () => void) => listeners.add(tell), removeEventListener: (_: string, tell: () => void) => listeners.delete(tell),
    }),
    // The stylesheet's shift holds for wide windows alone.
    getComputedStyle: () => ({ getPropertyValue: () => `${width >= 760 ? SHIFT : 0}px` }),
    setTimeout, clearTimeout,
  });
});
afterEach(() => { form.unmount(); HostElement.prototype.matches = matches; vi.unstubAllGlobals(); });

describe.each(["hover", "open", "icons"])("the side menu of a narrow window, picked as %s", (mode) => {
  it("is shut, and its button opens it over the page and shuts it again", async () => {
    pick(mode); await show();
    expect([isOpen(), form.one("[data-shift]").getAttribute("data-shift")]).toEqual([false, "0"]);
    expect([button().getAttribute("aria-label"), button().getAttribute("aria-expanded")]).toEqual(["Open the side menu", "false"]);
    await form.press(button());
    expect([isOpen(), form.one("[data-shift]").getAttribute("data-shift")]).toEqual([true, "0"]);
    expect([button().getAttribute("aria-label"), button().getAttribute("aria-expanded")]).toEqual(["Close the side menu", "true"]);
    await form.press(button());
    expect(isOpen()).toBe(false);
  });

  it("shuts as a page is chosen, at Escape, and at a press beside it, which does nothing else", async () => {
    pick(mode); await show();
    const ways: [string, () => Promise<unknown>][] = [
      ["a page", () => form.press(nav().querySelectorAll("a")[0])],
      ["Escape", () => dispatch(form.document.body, "keydown", { key: "Escape" })],
      // It stays until the press is over: what lies there would get the rest of it.
      ["beside it", async () => { const beside = form.one("[data-beside-rail]"); await dispatch(beside, "pointerdown"); expect(isOpen(), "under the finger").toBe(true); await dispatch(beside, "click"); }],
    ];
    for (const [way, go] of ways) {
      await form.press(button());
      expect(isOpen(), way).toBe(true);
      await go();
      expect(nav().getAttribute("aria-label")).toBe("Product navigation");
      expect([isOpen(), button().getAttribute("aria-expanded"), form.all("[data-beside-rail]").length], way).toEqual([false, "false", 0]);
      await act(async () => { form.document.activeElement?.blur(); });
    }
  });
});

it("is opened by its button alone, and not by the keyboard's focus on it", async () => {
  await show();
  await form.press(nav().querySelectorAll("a")[0]);
  expect(isOpen()).toBe(false);
  await form.press(button());
  await form.press(button());
  expect([isOpen(), form.focused()]).toEqual([false, "button"]);
});

it("stands open beside the page again in a wide window, as it was picked, without the button", async () => {
  pick("open"); await show();
  await form.press(button());
  await resized(1280);
  expect([isOpen(), nav().querySelectorAll("button").length, form.one("[data-shift]").getAttribute("data-shift")]).toEqual([false, 0, String(SHIFT)]);
  expect(form.document.documentElement.getAttribute("data-look-rail")).toBe("open");
  await resized(390);
  expect([isOpen(), form.one("[data-shift]").getAttribute("data-shift")]).toEqual([false, "0"]);
});
