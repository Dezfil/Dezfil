import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepTraversals, takeTraversals } from "./kept-traversals";
import { departure, leaveWithout } from "./departure";
import { watchSaves } from "./open-saves";
import { openPrivateState } from "./private-state";
import { watchPrivateWorkspace } from "./private-workspace";
import { STEP_SAID_MS, STEP_WAIT_MS, type StepWords } from "./steps-away";

/**
 * Back out of a page with something typed: the browser shows the page before
 * already, the router hears nothing until it is settled, and the document
 * goes only once the server has what was typed.
 */

/** A window's history as a browser keeps it: an entry has a key, a step is
 * heard once it is made. */
function browserHistory(win: EventTarget & { location: { href: string } }) {
  const entries = [
    { key: "maps", index: 0, state: { tree: "maps" }, href: "http://instance.test/maps" },
    { key: "map", index: 1, state: { tree: "map" }, href: "http://instance.test/maps/a" },
  ];
  let at = 1;
  const show = () => { win.location.href = entries[at].href; };
  const step = (by: number) => {
    at += by; show();
    win.dispatchEvent(Object.assign(new Event("popstate"), { state: entries[at].state }));
  };
  return {
    entries, step, at: () => entries[at].key,
    history: {
      get state() { return entries[at].state; },
      go: vi.fn((by: number) => { queueMicrotask(() => step(by)); }),
      pushState: vi.fn((state: unknown, _: string, href: string) => {
        entries.splice(at + 1, entries.length, { key: `new ${at + 1}`, index: at + 1, state: state as { tree: string }, href });
        at += 1; show();
      }),
    },
    navigation: { get currentEntry() { return entries[at]; }, entries: () => entries },
  };
}

/** A field of the kit that saves when it is left. */
function savingField(save: (typed: string) => void, more: Record<string, string> = {}) {
  const attributes: Record<string, string> = {};
  return {
    tagName: "INPUT", value: "typed", isConnected: true,
    dataset: { accepted: "before", onLeave: "", ...more } as Record<string, string>,
    getAttribute: (name: string) => attributes[name] ?? null,
    setAttribute: (name: string, value: string) => { attributes[name] = value; },
    focus: vi.fn(function (this: object) { (doc as unknown as { activeElement: object }).activeElement = this; }),
    blur() { (doc as unknown as { activeElement: object | null }).activeElement = null; save(this.value); },
  };
}

let win: EventTarget & { location: { origin: string; href: string; replace: ReturnType<typeof vi.fn>; assign: ReturnType<typeof vi.fn> }; fetch: typeof fetch; history?: unknown; navigation?: unknown };
let doc: EventTarget & { documentElement: { hidden: boolean; toggleAttribute: () => void }; visibilityState: string; title: string; activeElement: object | null; querySelector: () => object | null };
let browser: ReturnType<typeof browserHistory>;
let dispose: () => void;
let said: StepWords[];
const router = vi.fn();
const letGo: (() => void)[] = [];

/** A save on its way that the test answers. */
function saves() {
  let out = false, refused = false;
  letGo.push(watchSaves({ open: () => out, refused: () => refused }));
  return { sent: vi.fn(() => { out = true; }), take: () => { out = false; }, refuse: () => { out = false; refused = true; }, again: () => { refused = false; } };
}
const touch = () => doc.dispatchEvent(new Event("keydown"));
const after = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("localStorage", undefined); vi.stubGlobal("sessionStorage", undefined);
  win = Object.assign(new EventTarget(), { location: { origin: "http://instance.test", href: "http://instance.test/maps/a", replace: vi.fn(), assign: vi.fn() }, fetch: vi.fn<typeof fetch>(async () => Response.json({ account: { id: "alice" } })) });
  doc = Object.assign(new EventTarget(), { documentElement: { hidden: false, toggleAttribute: vi.fn() }, visibilityState: "visible", title: "A map", activeElement: null, querySelector: () => null });
  browser = browserHistory(win);
  Object.assign(win, { history: browser.history, navigation: browser.navigation });
  vi.stubGlobal("window", win); vi.stubGlobal("document", doc);
  openPrivateState("alice");
  said = []; router.mockReset();
  dispose = watchPrivateWorkspace("alice", vi.fn(), undefined, (words) => { said.push(words); });
  // As the router's own listener, added after the workspace's.
  win.addEventListener("popstate", router);
  await after(0);
});
afterEach(() => { touch(); dispose(); letGo.splice(0).forEach((go) => go()); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("Back with something typed in a field that saves when it is left", () => {
  it("waits for a slow save, then goes where the browser stands", async () => {
    const save = saves(), field = savingField(save.sent);
    doc.activeElement = field; touch();
    browser.step(-1);
    expect(save.sent).toHaveBeenCalledExactlyOnceWith("typed");
    await after(STEP_WAIT_MS / 2);
    expect(win.location.replace).not.toHaveBeenCalled();
    expect(doc.documentElement.hidden).toBe(false);
    save.take(); await after(200);
    expect(win.location.replace).toHaveBeenCalledExactlyOnceWith("http://instance.test/maps");
    expect(router).not.toHaveBeenCalled();
  });

  it("says that it saves only when that takes a moment", async () => {
    const save = saves();
    doc.activeElement = savingField(save.sent); touch();
    browser.step(-1);
    await after(STEP_SAID_MS - 50);
    expect(said).toEqual([]);
    await after(100);
    expect(said).toEqual(["saving"]);
    save.take(); await after(200);
    expect(said).toEqual(["saving", null]);
  });

  it("stays on the page, at its own address and in its field, when the save is refused", async () => {
    const save = saves(), field = savingField(save.sent);
    doc.activeElement = field; touch();
    browser.step(-1);
    save.refuse(); await after(500);
    expect(win.location.replace).not.toHaveBeenCalled();
    expect(browser.at()).toBe("map");
    expect(browser.history.go).toHaveBeenCalledExactlyOnceWith(1);
    expect(field.focus).toHaveBeenCalledOnce();
    expect(router).not.toHaveBeenCalled();
  });

  it("stays when the field itself says that what was typed cannot be", async () => {
    const field = savingField(() => { field.setAttribute("aria-invalid", "true"); });
    doc.activeElement = field; touch();
    browser.step(-1); await after(500);
    expect(win.location.replace).not.toHaveBeenCalled();
    expect(browser.at()).toBe("map");
  });

  it("stays when no answer comes, says so, and hushes once it is stored after all", async () => {
    const save = saves();
    doc.activeElement = savingField(save.sent); touch();
    browser.step(-1);
    await after(STEP_WAIT_MS + 200);
    expect(win.location.replace).not.toHaveBeenCalled();
    expect(browser.at()).toBe("map");
    expect(said.at(-1)).toBe("unsaved");
    save.take(); await after(1_000);
    expect(said.at(-1)).toBeNull();
  });

  it("puts the page back with the router's own state where the browser names no entries", async () => {
    Object.assign(win, { navigation: undefined });
    const save = saves();
    doc.activeElement = savingField(save.sent); touch();
    browser.step(-1);
    save.refuse(); await after(500);
    expect(browser.history.pushState).toHaveBeenCalledExactlyOnceWith({ tree: "map" }, "", "http://instance.test/maps/a");
    expect(win.location.href).toBe("http://instance.test/maps/a");
  });

  it("lets a second Back go with the browser's own question, unless something was typed since", async () => {
    const save = saves(), field = savingField(save.sent);
    doc.activeElement = field; touch();
    browser.step(-1); save.refuse(); await after(500);
    doc.dispatchEvent(new Event("input"));
    browser.step(-1); save.refuse(); await after(500);
    expect(win.location.replace).not.toHaveBeenCalled();
    browser.step(-1);
    expect(win.location.replace).toHaveBeenCalledExactlyOnceWith("http://instance.test/maps");
    const question = new Event("beforeunload", { cancelable: true });
    win.dispatchEvent(question);
    expect(question.defaultPrevented).toBe(true);
  });

  it("goes one step for each Back made while it waits, and nowhere when Forward took one back", async () => {
    browser.entries.unshift({ key: "home", index: 0, state: { tree: "home" }, href: "http://instance.test/" });
    browser.entries.forEach((entry, index) => { entry.index = index; });
    browser.history.pushState({ tree: "map" }, "", "http://instance.test/maps/a");
    const save = saves();
    doc.activeElement = savingField(save.sent); touch();
    browser.step(-1); browser.step(1);
    save.take(); await after(500);
    expect(win.location.replace).not.toHaveBeenCalled();
    doc.activeElement = savingField(save.sent); touch();
    browser.step(-1); browser.step(-1);
    save.take(); await after(500);
    expect(win.location.replace).toHaveBeenCalledExactlyOnceWith(win.location.href);
    expect(router).not.toHaveBeenCalled();
  });
});

describe("Back with nothing to wait for", () => {
  it.each([
    ["no field", () => null],
    ["a field nothing was typed in", () => savingField(() => undefined, { accepted: "typed" })],
    ["a field with a button of its own", () => { const field = savingField(() => undefined); delete field.dataset.onLeave; return field; }],
  ])("goes at once from %s", (_, field) => {
    doc.activeElement = field(); touch();
    browser.step(-1);
    expect(win.location.replace).toHaveBeenCalledExactlyOnceWith("http://instance.test/maps");
  });

  it("leaves a step to the page that takes it, and what stands in its field", async () => {
    const save = saves(), take = vi.fn();
    letGo.push(takeTraversals(() => true, take));
    doc.activeElement = savingField(save.sent); touch();
    browser.step(-1); await after(200);
    expect(take).toHaveBeenCalledOnce();
    expect(save.sent).not.toHaveBeenCalled();
  });

  it("waits for nothing once the session has ended", async () => {
    const save = saves();
    doc.activeElement = savingField(save.sent); touch();
    browser.step(-1);
    win.dispatchEvent(new Event("dezfil:account-changed"));
    save.take(); await after(200);
    expect(win.location.replace.mock.calls.length).toBeLessThanOrEqual(1);
    expect(browser.history.go).not.toHaveBeenCalled();
  });
});

describe("a reload or a Back into another document", () => {
  const unload = () => { const event = new Event("beforeunload", { cancelable: true }); win.dispatchEvent(event); return event.defaultPrevented; };
  it("sends what was typed and has the browser ask while that is on its way", () => {
    const save = saves();
    doc.activeElement = savingField(save.sent); touch();
    expect(unload()).toBe(true);
    expect(save.sent).toHaveBeenCalledOnce();
  });
  it("asks while a change is on its way or was not taken, wherever the focus is", () => {
    const save = saves();
    save.sent();
    expect(unload()).toBe(true);
    save.take();
    expect(unload()).toBe(false);
    save.refuse();
    expect(unload()).toBe(true);
  });
  it("asks for what is typed and cannot be sent as it is", () => {
    const field = savingField(() => undefined);
    field.setAttribute("aria-invalid", "true");
    doc.activeElement = field; touch();
    expect(unload()).toBe(true);
  });
  it("sends what waits for a pause in the typing", () => {
    let out = false;
    letGo.push(watchSaves({ send: () => { out = true; }, open: () => out, refused: () => false }));
    expect(unload()).toBe(true);
  });
  it("asks nothing with nothing typed", () => {
    saves();
    doc.activeElement = savingField(() => undefined, { accepted: "typed" });
    expect(unload()).toBe(false);
  });
  // A link that brings a file is heard as the end of the page, which stays.
  it("leaves the focus where nothing is typed: on a button, or in a field as it was", () => {
    const button = { ...savingField(() => undefined), tagName: "BUTTON", value: "", dataset: {} };
    const untyped = savingField(() => undefined, { accepted: "typed" });
    for (const at of [button, untyped]) {
      doc.activeElement = at;
      expect(unload()).toBe(false);
      expect(doc.activeElement).toBe(at);
    }
  });
  it("is asked about while a step waits as well: what waits its turn was not sent", async () => {
    const save = saves();
    doc.activeElement = savingField(save.sent); touch();
    browser.step(-1); await after(STEP_SAID_MS);
    expect(unload()).toBe(true);
    expect(save.sent).toHaveBeenCalledOnce();
    save.take(); await after(200);
    expect(unload()).toBe(false);
  });
});

describe("a link to another page", () => {
  const unload = () => { const event = new Event("beforeunload", { cancelable: true }); win.dispatchEvent(event); return event.defaultPrevented; };
  /** The router's own handler on the link: the page changes, the document stays. */
  let opened: ReturnType<typeof vi.fn<() => void>>;
  beforeEach(() => { opened = vi.fn<() => void>(); doc.addEventListener("click", opened); });
  const link = (href = "/data", more: Record<string, string> = {}) => {
    const attributes: Record<string, string> = { href, ...more };
    const it = {
      isConnected: true,
      closest: () => it,
      getAttribute: (name: string) => attributes[name] ?? null,
      hasAttribute: (name: string) => name in attributes,
      click: (keys: Record<string, unknown> = {}) => {
        const event = Object.assign(new Event("click", { cancelable: true }), keys);
        Object.defineProperty(event, "target", { value: it });
        doc.dispatchEvent(event);
        return event.defaultPrevented;
      },
    };
    return it;
  };
  const asked = () => win.location.assign.mock.calls.map(([to]) => to);

  it("is followed at once with nothing to save", () => {
    saves();
    expect([link().click(), opened.mock.calls.length, asked()]).toEqual([false, 1, []]);
  });

  it("has the browser ask where a change was not taken", () => {
    saves().refuse();
    expect([link().click(), opened.mock.calls.length, asked()]).toEqual([true, 0, ["http://instance.test/data"]]);
    expect(unload()).toBe(true);
  });

  it("has the browser ask where a text stands in its field that cannot be sent", () => {
    doc.querySelector = () => savingField(() => undefined);
    expect([link().click(), opened.mock.calls.length, asked()]).toEqual([true, 0, ["http://instance.test/data"]]);
    expect(unload()).toBe(true);
  });

  it("is followed while a change is on its way, which arrives without the page", () => {
    saves().sent(); touch();
    expect([link().click(), opened.mock.calls.length, asked()]).toEqual([false, 1, []]);
  });

  it("has the browser ask where the press itself sends a refused change once more", () => {
    const save = saves(); save.refuse();
    // The press leaves the field with the text in it, and so saves it again.
    touch(); save.sent(); save.again();
    expect([link().click(), opened.mock.calls.length, asked()]).toEqual([true, 0, ["http://instance.test/data"]]);
    expect(unload()).toBe(true);
  });

  it("is followed once a refused change is typed over and on its way", () => {
    const save = saves(); save.refuse(); save.again();
    touch(); save.sent();
    expect([link().click(), opened.mock.calls.length, asked()]).toEqual([false, 1, []]);
  });

  it.each([
    ["opens another tab", () => link("/data", { target: "_blank" }).click()],
    ["brings a file", () => link("/data", { download: "" }).click()],
    ["goes to another site, where the browser asks by itself", () => link("https://example.org/").click()],
    ["stays on the page", () => link("/maps/a#layers").click()],
    ["is pressed with a key for another tab", () => link().click({ metaKey: true })],
  ])("is let through where it %s", (_, press) => {
    saves().refuse();
    expect([press(), opened.mock.calls.length, asked()]).toEqual([false, 1, []]);
  });

  it("is left to a page that has a question of its own", () => {
    saves().refuse();
    letGo.push(takeTraversals(() => true, vi.fn()));
    expect([link().click(), opened.mock.calls.length, asked()]).toEqual([false, 1, []]);
    letGo.pop()!();
    letGo.push(keepTraversals(() => true));
    expect([link().click(), opened.mock.calls.length, asked()]).toEqual([false, 2, []]);
  });
});

describe("a person who has decided to go", () => {
  const unload = () => { const event = new Event("beforeunload", { cancelable: true }); win.dispatchEvent(event); return event.defaultPrevented; };
  /** Typed, refused and brought back into its field by a first Back. */
  const broughtBack = async () => {
    const save = saves(), field = savingField(save.sent);
    doc.activeElement = field; touch();
    browser.step(-1); save.refuse(); await after(500);
    expect([save.sent.mock.calls.length, doc.activeElement]).toEqual([1, field]);
    return { save, field };
  };

  it("sends nothing by the second Back, nor by the question before the page goes", async () => {
    const { save } = await broughtBack();
    browser.step(-1);
    expect(win.location.replace).toHaveBeenCalledOnce();
    expect([unload(), save.sent.mock.calls.length]).toEqual([true, 1]);
  });

  it("sends nothing by a reload either, once the text was brought back and nothing typed since", async () => {
    const { save } = await broughtBack();
    expect([unload(), save.sent.mock.calls.length]).toEqual([true, 1]);
    // Typed again, it is a change like any other.
    doc.dispatchEvent(new Event("input"));
    expect([unload(), save.sent.mock.calls.length]).toEqual([true, 2]);
  });

  it("who then stays has the page as it was before: what is typed is sent and waited for", async () => {
    const { save, field } = await broughtBack();
    browser.step(-1);
    expect(unload()).toBe(true);
    browser.step(1);
    // Stay, and typing goes on.
    touch(); doc.activeElement = field; doc.dispatchEvent(new Event("input"));
    expect(departure()).toBeNull();
    win.location.replace.mockClear();
    browser.step(-1); await after(100);
    expect([save.sent.mock.calls.length, win.location.replace.mock.calls.length]).toEqual([2, 0]);
  });

  it("by the page's own question is not asked again, and nothing is sent", () => {
    const save = saves();
    save.refuse();
    doc.activeElement = savingField(save.sent);
    expect(unload()).toBe(true);
    save.sent.mockClear(); doc.activeElement = savingField(save.sent);
    leaveWithout("asked");
    expect(unload()).toBe(false);
    browser.step(-1);
    expect([win.location.replace.mock.calls.length, save.sent.mock.calls.length]).toEqual([1, 0]);
  });

  it("and whose page did not go is asked again from the next touch on, a key still held aside", () => {
    saves().refuse();
    leaveWithout("asked");
    doc.dispatchEvent(Object.assign(new Event("keydown"), { repeat: true }));
    expect(unload()).toBe(false);
    doc.dispatchEvent(new Event("pointerdown"));
    expect(unload()).toBe(true);
  });
});
