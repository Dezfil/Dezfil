import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { CameFrom } from "./came-from";
import { PhoneTop } from "./PhoneTop";
import { usePhonePage, type PhonePage } from "./phone-page";
import { coveredRoom } from "./screen-keyboard";

/**
 * A page that has a phone's whole screen: its mark, its room over the
 * phone's keyboard, and its way back.
 */

const address = vi.hoisted(() => ({ now: "/workflows" }));
vi.mock("next/navigation", () => ({ usePathname: () => address.now }));
vi.mock("next/link", () => ({ default: ({ children, ...rest }: { children: ReactNode; href: string }) => <a {...rest}>{children}</a> }));

let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>;
let entry: Record<string, unknown> | null;
let back: ReturnType<typeof vi.fn>;
const size = (width: number, height: number) => Object.assign(host.document.documentElement, { clientWidth: width, clientHeight: height });
const show = (node: ReactNode) => act(async () => root.render(node));

beforeEach(() => {
  host = installDomHost();
  size(390, 844);
  entry = { __NA: true };
  back = vi.fn();
  address.now = "/workflows";
  Object.assign(host.window, {
    matchMedia: () => ({ matches: true }),
    history: { get state() { return entry; }, replaceState: (state: Record<string, unknown>) => { entry = state; }, back },
  });
  Object.assign(host.document.body, { toggleAttribute: (name: string, on: boolean) => { if (on) host.document.body.setAttribute(name, ""); else host.document.body.removeAttribute(name); } });
  root = createRoot(host.document.body as unknown as Element);
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); });

describe("the room over a phone's keyboard", () => {
  const seen = (height: number, offsetTop = 0, scale = 1) => ({ height, offsetTop, scale });
  it.each([
    ["no keyboard", 844, seen(844), { top: 0, bottom: 0, low: false }],
    ["a keyboard", 844, seen(508), { top: 0, bottom: 336, low: false }],
    ["a keyboard that pushed the page up", 844, seen(508, 60), { top: 60, bottom: 276, low: false }],
    ["a small phone's keyboard, with room for a card under the top row", 568, seen(324), { top: 0, bottom: 244, low: false }],
    ["one that is a little higher", 568, seen(312), { top: 0, bottom: 256, low: true }],
    ["a phone on its side", 390, seen(190), { top: 0, bottom: 200, low: true }],
    ["a page that is pinched larger", 844, seen(422, 100, 2), { top: 0, bottom: 0, low: false }],
    ["a browser that does not tell", 844, null, { top: 0, bottom: 0, low: false }],
  ])("is what %s leaves", (_, page, part, room) => {
    expect(coveredRoom(page, part)).toEqual(room);
  });
});

function Page({ as }: { as: PhonePage }) {
  return <p>{usePhonePage(as) ?? "wide"}</p>;
}

describe("a page on a phone", () => {
  it("is marked while the window is a phone's, and keeps clear of the keyboard", async () => {
    const heard: (() => void)[] = [];
    const seen = { height: 844, offsetTop: 0, scale: 1, addEventListener: (_: string, fn: () => void) => heard.push(fn), removeEventListener: () => {} };
    Object.assign(host.window, { visualViewport: seen });
    const { body } = host.document;
    await show(<Page as="whole" />);
    expect([body.getAttribute("data-phone-page"), body.textContent]).toEqual(["whole", "foot"]);
    seen.height = 500;
    heard.forEach((fn) => fn());
    expect([body.style["--phone-covered"], body.hasAttribute("data-phone-keys")]).toEqual(["344px", true]);
    size(1280, 720);
    await act(async () => { host.window.dispatchEvent({ type: "resize" }); });
    expect([body.hasAttribute("data-phone-page"), body.hasAttribute("data-phone-keys"), body.style["--phone-covered"], body.textContent]).toEqual([false, false, undefined, "wide"]);
  });
});

describe("the way back", () => {
  const press = async (keys: object = {}) => {
    const event = Object.assign(new (class { type = "click"; bubbles = true; cancelable = true; button = 0; defaultPrevented = false; timeStamp = 1; stopped = false; target = null; currentTarget = null; preventDefault() { this.defaultPrevented = true; } stopPropagation() {} })(), keys);
    await act(async () => { (host.document.body.querySelector('[aria-label="Back"]') as HostElement).dispatchEvent(event as never); });
    return event.defaultPrevented;
  };
  const page = () => <><CameFrom /><PhoneTop back="/workflows">The page</PhoneTop></>;

  it("leads to the list where the page was opened by its address", async () => {
    await show(page());
    expect(host.document.body.querySelector('[aria-label="Back"]')!.getAttribute("href")).toBe("/workflows");
    expect(await press()).toBe(false);
    expect(back).not.toHaveBeenCalled();
  });

  it("asks the browser's own list of entries, where it has one", async () => {
    for (const [index, stays] of [[0, false], [3, true]] as const) {
      Object.assign(host.window, { navigation: { currentEntry: { index } } });
      await show(page());
      expect(await press(), `entry ${index}`).toBe(stays);
    }
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("finds its mark again after the router wrote the entry once more", async () => {
    vi.useFakeTimers();
    try {
      await show(page());
      address.now = "/workflows/one";
      await show(page());
      entry = { __NA: true, tree: "with its data" };
      await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
      expect(await press()).toBe(true);
      expect(entry).toMatchObject({ tree: "with its data" });
    } finally { vi.useRealTimers(); }
  });

  it("is the browser's own step where the page was opened from another one", async () => {
    await show(page());
    // The router has written the new entry by the time the page is drawn.
    entry = { __NA: true, tree: "workflow" };
    address.now = "/workflows/one";
    await show(page());
    expect(entry).toMatchObject({ __NA: true, tree: "workflow" });
    expect(await press()).toBe(true);
    expect(back).toHaveBeenCalledTimes(1);
    // A click that asks for a new tab is the link's.
    expect(await press({ metaKey: true })).toBe(false);
    expect(back).toHaveBeenCalledTimes(1);
  });
});
