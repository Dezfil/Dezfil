import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TRAVERSAL_GRACE_MS, WAIT_SAID_MS, watchPrivateWorkspace } from "./private-workspace";
import { keepTraversals, takeTraversals } from "./kept-traversals";
import { accountChanged, openPrivateState } from "./private-state";

/**
 * Where the page stands after it was hidden for a read of the session. A page
 * that is not drawn has no height, so the browser takes it to its top; the
 * window here does the same.
 */

const alice = () => Response.json({ account: { id: "alice" } });
let ask: ReturnType<typeof vi.fn<() => Response | Promise<Response>>>;
let answers: ((response: Response) => void)[] = [];
/** The next reads of the session are answered by hand. */
const hold = () => ask.mockImplementation(() => new Promise<Response>(resolve => { answers.push(resolve); }));
const answer = async (response = alice()) => { answers.shift()!(response); await pass(0); };
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

let at: { x: number; y: number }, root: { hidden: boolean; waiting: boolean };
let order: string[];
const drawn = () => !root.hidden && !root.waiting;
const settle = () => { if (!drawn()) at = { x: 0, y: 0 }; };
const scrollTo = vi.fn((to: ScrollToOptions) => { order.push("place"); if (drawn()) at = { x: to.left!, y: to.top! }; });
let win: EventTarget & { location: { replace: ReturnType<typeof vi.fn> } };
let doc: EventTarget & { visibilityState: string; activeElement: object | null; body: object };
let dispose: (() => void) | undefined;
const watch = async () => { dispose = watchPrivateWorkspace("alice", () => {}); await pass(0); };
const focus = async () => { win.dispatchEvent(new Event("focus")); await pass(0); };
const look = async (state: "hidden" | "visible") => { doc.visibilityState = state; doc.dispatchEvent(new Event("visibilitychange")); await pass(0); };
const backAt = (x: number, y: number) => {
  expect(at).toEqual({ x, y });
  expect(scrollTo.mock.calls).toEqual([[{ left: x, top: y, behavior: "instant" }]]);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0);
  vi.stubGlobal("BroadcastChannel", undefined);
  const nothing = { length: 0, getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, clear: () => {} };
  vi.stubGlobal("localStorage", nothing); vi.stubGlobal("sessionStorage", nothing);
  answers = []; order = []; ask = vi.fn(alice); scrollTo.mockClear();
  at = { x: 0, y: 0 }; root = { hidden: false, waiting: false };
  const element = {
    get hidden() { return root.hidden; },
    set hidden(value: boolean) { root.hidden = value; settle(); },
    toggleAttribute: (_: string, on: boolean) => { root.waiting = on; settle(); },
  };
  win = Object.defineProperties(Object.assign(new EventTarget(), {
    location: { origin: "http://instance.test", href: "http://instance.test/maps", replace: vi.fn() },
    fetch: (async () => ask()) as typeof fetch, scrollTo,
  }), { scrollX: { get: () => at.x }, scrollY: { get: () => at.y } });
  doc = Object.assign(new EventTarget(), { documentElement: element, visibilityState: "visible", title: "Maps", body: {}, activeElement: null });
  vi.stubGlobal("window", win); vi.stubGlobal("document", doc);
  openPrivateState("alice");
});
afterEach(() => { dispose?.(); dispose = undefined; vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("is where it was, at once, when the window is looked at again", async () => {
  await watch();
  at = { x: 12, y: 840 };
  await focus();
  backAt(12, 840);
});

it("is where it was when its tab was out of sight", async () => {
  await watch();
  at = { x: 0, y: 840 };
  await look("hidden");
  expect(at.y).toBe(0);
  await look("visible");
  backAt(0, 840);
});

it("is where it was before the first of several reads", async () => {
  await watch();
  at = { x: 0, y: 840 };
  hold();
  await look("hidden");
  await look("visible"); await focus(); await focus();
  // The answers to the reads before the last say nothing any more.
  await answer(); await answer();
  expect(scrollTo).not.toHaveBeenCalled();
  await answer();
  backAt(0, 840);
  // The next time it is where it is then.
  scrollTo.mockClear(); at = { x: 0, y: 300 };
  await focus(); await answer();
  backAt(0, 300);
});

it("is where it was after the line that says what it waits for, and before the focus is back", async () => {
  await watch();
  at = { x: 0, y: 840 };
  doc.activeElement = { isConnected: true, focus: () => { order.push("focus"); } };
  hold();
  await focus();
  await pass(WAIT_SAID_MS);
  expect(root).toEqual({ hidden: false, waiting: true });
  await focus();
  await answer(); await answer();
  expect(root).toEqual({ hidden: false, waiting: false });
  backAt(0, 840);
  expect(order).toEqual(["place", "focus"]);
});

it.each([
  ["the account is another one", async () => { ask.mockImplementation(() => Response.json({ account: { id: "bob" } })); await focus(); }],
  ["it was changed here", async () => { accountChanged(); await pass(0); }],
])("is nowhere when the document ends because %s", async (_, end) => {
  await watch();
  at = { x: 0, y: 840 };
  await end();
  await pass(5_000);
  expect(win.location.replace).toHaveBeenCalledOnce();
  expect(scrollTo).not.toHaveBeenCalled();
});

it("is not moved as it is shown for the first time, nor by a read that does not hide it", async () => {
  // The browser has taken a page that was loaded again to where it stood.
  at = { x: 0, y: 840 };
  await watch();
  const letGo = keepTraversals(() => true);
  try {
    win.dispatchEvent(new Event("popstate")); await pass(0);
    expect(scrollTo).not.toHaveBeenCalled();
  } finally { letGo(); }
});

it.each([
  ["left to the router by a Back or Forward that goes on", () => keepTraversals(() => true), false],
  ["where it was when it takes the Back or Forward and stays", () => takeTraversals(() => true, () => { order.push("asked"); }), true],
])("is %s", async (_, claim, stays) => {
  await watch();
  at = { x: 0, y: 840 };
  const letGo = claim();
  try {
    hold();
    win.dispatchEvent(new Event("popstate"));
    await pass(TRAVERSAL_GRACE_MS);
    expect(root.hidden).toBe(true);
    await answer();
    expect(root.hidden).toBe(false);
    if (!stays) { expect(scrollTo).not.toHaveBeenCalled(); return; }
    backAt(0, 840);
    expect(order).toEqual(["place", "asked"]);
  } finally { letGo(); }
});
