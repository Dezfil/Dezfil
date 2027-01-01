import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WAIT_SAID_MS, watchPrivateWorkspace } from "./private-workspace";
import { ACCOUNT_CHANGED_EVENT, openPrivateState } from "./private-state";

/**
 * What the workspace does while its server does not answer. Only an answer
 * about the account may end the document; a busy, starting or missing server
 * has given none.
 */

function memory(): Storage {
  const data = new Map<string, string>();
  return { get length() { return data.size; }, getItem: key => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); }, removeItem: key => { data.delete(key); }, key: index => [...data.keys()][index] ?? null, clear: () => data.clear() };
}
const alice = () => Response.json({ account: { id: "alice" } });
const later = (status = 503, retryAfter?: number) => () => new Response("Come back later.", { status, headers: retryAfter === undefined ? {} : { "retry-after": String(retryAfter) } });
let ask: ReturnType<typeof vi.fn<() => Response | Promise<Response>>>;
let win: EventTarget & { location: { origin: string; href: string; replace: ReturnType<typeof vi.fn> }; fetch: typeof fetch };
let doc: EventTarget & { documentElement: { hidden: boolean; toggleAttribute: (name: string, on: boolean) => void }; visibilityState: string; title: string; body: object; activeElement: object | null };
let dispose: (() => void) | undefined;
const ready = vi.fn(), waiting = vi.fn();
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const watch = async () => { dispose = watchPrivateWorkspace("alice", ready, waiting); await pass(0); };
const focus = async () => { win.dispatchEvent(new Event("focus")); await pass(0); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0);
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("localStorage", memory()); vi.stubGlobal("sessionStorage", memory());
  ask = vi.fn(alice);
  win = Object.assign(new EventTarget(), { location: { origin: "http://instance.test", href: "http://instance.test/maps/a", replace: vi.fn() }, fetch: (async () => ask()) as typeof fetch, scrollTo: () => {} });
  doc = Object.assign(new EventTarget(), { documentElement: { hidden: false, toggleAttribute: vi.fn() }, visibilityState: "visible", title: "Alice's map", body: {}, activeElement: null });
  vi.stubGlobal("window", win); vi.stubGlobal("document", doc);
  openPrivateState("alice");
  ready.mockClear(); waiting.mockClear();
});
afterEach(() => { dispose?.(); dispose = undefined; vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each([["503", later()], ["429", later(429)], ["502", later(502)], ["500", later(500)], ["no connection", () => Promise.reject(new TypeError("Failed to fetch"))]] as const)(
  "keeps the document through %s and shows it again once the server names its account", async (_, answer) => {
    await watch();
    ask.mockImplementationOnce(answer).mockImplementationOnce(answer);
    await focus();
    expect(doc.documentElement.hidden).toBe(true);
    await pass(999);
    expect(ask).toHaveBeenCalledTimes(2);
    await pass(1);
    expect(ask).toHaveBeenCalledTimes(3);
    await pass(1_999);
    expect(ask).toHaveBeenCalledTimes(3);
    await pass(1);
    expect(ask).toHaveBeenCalledTimes(4);
    expect(doc.documentElement.hidden).toBe(false);
    expect(win.location.replace).not.toHaveBeenCalled();
    expect(ready.mock.calls).toEqual([[true]]);
    expect(doc.title).toBe("Alice's map");
  });

it("asks no sooner than the server said, however often the window is looked at", async () => {
  await watch();
  ask.mockImplementationOnce(later(503, 20));
  await focus();
  for (let second = 0; second < 19; second++) { await focus(); await pass(1_000); }
  expect(ask).toHaveBeenCalledTimes(2);
  await pass(1_000);
  expect(ask).toHaveBeenCalledTimes(3);
  expect(doc.documentElement.hidden).toBe(false);
});

it("says what it waits for after a moment, and puts the focus back", async () => {
  const field = { isConnected: true, focus: vi.fn() };
  await watch();
  doc.activeElement = field;
  let answer!: (value: Response) => void;
  ask.mockImplementationOnce(() => new Promise<Response>(resolve => { answer = resolve; }));
  await focus();
  await pass(WAIT_SAID_MS - 1);
  expect(waiting).not.toHaveBeenCalled(); expect(doc.documentElement.hidden).toBe(true);
  await pass(1);
  // The line is drawn, so the root is not hidden; everything else in it is.
  expect(waiting.mock.calls).toEqual([[true]]); expect(doc.documentElement.hidden).toBe(false);
  expect(doc.documentElement.toggleAttribute).toHaveBeenLastCalledWith("data-waiting", true);
  answer(alice()); await pass(0);
  expect(waiting.mock.calls).toEqual([[true], [false]]);
  expect(doc.documentElement.toggleAttribute).toHaveBeenLastCalledWith("data-waiting", false);
  expect(field.focus).toHaveBeenCalledOnce();
});

it("puts the focus back after a quick answer too, where the browser took it from a page it did not draw", async () => {
  const field = { isConnected: true, focus: vi.fn() };
  const looks = [
    // Back in the window.
    () => focus(),
    // Back in the tab, which was not drawn all the time it was away.
    async () => {
      Object.assign(doc, { visibilityState: "hidden" }); doc.dispatchEvent(new Event("visibilitychange"));
      doc.activeElement = doc.body;
      Object.assign(doc, { visibilityState: "visible" }); doc.dispatchEvent(new Event("visibilitychange")); await pass(0);
    },
  ];
  await watch();
  for (const [i, look] of looks.entries()) {
    doc.activeElement = field;
    ask.mockImplementationOnce(() => { doc.activeElement = doc.body; return alice(); });
    await look();
    expect(doc.documentElement.hidden).toBe(false);
    expect(field.focus).toHaveBeenCalledTimes(i + 1);
  }
  // Something else asked for it meanwhile: it stays there.
  doc.activeElement = field;
  ask.mockImplementationOnce(() => { doc.activeElement = { isConnected: true, focus: vi.fn() }; return alice(); });
  await focus();
  expect(field.focus).toHaveBeenCalledTimes(looks.length);
});

it("says nothing and moves no focus on a quick answer", async () => {
  const field = { isConnected: true, focus: vi.fn() };
  await watch(); doc.activeElement = field;
  await focus(); await pass(5_000);
  expect(waiting).not.toHaveBeenCalled(); expect(field.focus).not.toHaveBeenCalled();
});

it("does not ask from the background, and asks at once when it is looked at again", async () => {
  await watch();
  ask.mockImplementationOnce(later());
  await focus();
  doc.visibilityState = "hidden"; doc.dispatchEvent(new Event("visibilitychange"));
  await pass(60_000);
  expect(ask).toHaveBeenCalledTimes(2);
  doc.visibilityState = "visible"; doc.dispatchEvent(new Event("visibilitychange")); await pass(0);
  expect(ask).toHaveBeenCalledTimes(3);
  expect(doc.documentElement.hidden).toBe(false);
});

it("waits for the first answer as well before anything private is mounted", async () => {
  ask.mockImplementationOnce(later());
  await watch(); await pass(999);
  expect(ready).not.toHaveBeenCalled(); expect(win.location.replace).not.toHaveBeenCalled();
  await pass(1);
  expect(ready.mock.calls).toEqual([[true]]);
});

it.each([["another account", () => Response.json({ account: { id: "bob" } })], ["an ended session", () => Response.json({ error: { code: "unauthenticated" } }, { status: 401 })]] as const)(
  "ends the document on %s after a wait, and lets a question about unsaved work go", async (_, answer) => {
    const letGo = vi.fn(); win.addEventListener(ACCOUNT_CHANGED_EVENT, letGo);
    await watch();
    ask.mockImplementationOnce(later()).mockImplementationOnce(answer);
    await focus(); await pass(1_000);
    expect(win.location.replace).toHaveBeenCalledOnce();
    expect(ready).toHaveBeenLastCalledWith(false);
    expect(letGo).toHaveBeenCalled();
  });

it("loads itself anew at once the first time, and later and later after that", async () => {
  ask.mockImplementation(() => new Response(null, { status: 401 }));
  await watch();
  expect(win.location.replace).toHaveBeenCalledTimes(1);
  // The new copy in the same tab meets the same answer.
  for (const [loads, wait] of [[2, 1_000], [3, 2_000], [4, 4_000]]) {
    dispose?.(); openPrivateState("alice");
    await watch(); await pass(wait - 1);
    expect(win.location.replace).toHaveBeenCalledTimes(loads - 1);
    await pass(1);
    expect(win.location.replace).toHaveBeenCalledTimes(loads);
  }
  // After some quiet minutes the next one is a first one again.
  dispose?.(); openPrivateState("alice"); await pass(5 * 60_000);
  await watch();
  expect(win.location.replace).toHaveBeenCalledTimes(5);
});

it("loads itself anew at once again after a page that stood", async () => {
  for (const loads of [1, 2, 3]) {
    await watch(); await pass(30_000);
    // Somebody signs out elsewhere, or steps back to a page that was kept.
    win.dispatchEvent(new Event(ACCOUNT_CHANGED_EVENT));
    expect(win.location.replace).toHaveBeenCalledTimes(loads);
    expect(waiting).not.toHaveBeenCalled();
    dispose?.(); openPrivateState("alice");
  }
});

it("still waits longer each time where each new copy is shown and ended at once", async () => {
  for (const [loads, wait] of [[1, 0], [2, 1_000], [3, 2_000], [4, 4_000]]) {
    await watch();
    expect(ready).toHaveBeenLastCalledWith(true);
    win.dispatchEvent(new Event(ACCOUNT_CHANGED_EVENT));
    if (wait) { await pass(wait - 1); expect(win.location.replace).toHaveBeenCalledTimes(loads - 1); await pass(1); }
    expect(win.location.replace).toHaveBeenCalledTimes(loads);
    dispose?.(); openPrivateState("alice");
  }
});
