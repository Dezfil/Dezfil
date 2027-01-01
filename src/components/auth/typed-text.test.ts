import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installStores, keysOf, readable } from "../testing/browser-store";
import { NO_TYPED_TEXT } from "./no-typed-text";
import { ACCOUNT_STORAGE_KEY, accountChanged, closePrivateState, openPrivateState, SESSION_STORAGE_KEY, sweepTypedText, TYPED_TEXT } from "./private-state";
import { forgetTyped, IN_ALL, keepTyped, LONGEST, MOST, thatFit, typedBefore, type TypedPlace } from "./typed-text";

/**
 * Text that is typed and not saved stays in the tab, a moment after the last
 * key, for as long as the session lasts that it was typed in, and no longer.
 */

const QUERY: TypedPlace = ["map", "query", ""];
const SECRET = "SELECT 'nobody else reads this'";
let all: Storage, tab: Storage;
let page: EventTarget, doc: EventTarget & { visibilityState: string };
const typed = () => keysOf(tab).filter((key) => key.startsWith(TYPED_TEXT));
/** The page is loaded anew: its memory is gone, and the tab's store is not. */
const loadAnew = (account = "alice", session: string | null = "first") => { closePrivateState(false); openPrivateState(account, session); };

beforeEach(() => {
  vi.useFakeTimers();
  ({ all, tab } = installStores());
  page = new EventTarget(); doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("window", page); vi.stubGlobal("document", doc); vi.stubGlobal("BroadcastChannel", undefined);
  openPrivateState("alice", "first");
});
afterEach(() => { closePrivateState(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("when it is written", () => {
  it("is a moment after the last key, as the text is by then", () => {
    let text = "S";
    keepTyped(QUERY, () => text);
    vi.advanceTimersByTime(300);
    text = "SE"; keepTyped(QUERY, () => text);
    vi.advanceTimersByTime(300);
    expect(typed()).toEqual([]);
    vi.advanceTimersByTime(100);
    expect(typedBefore(QUERY)).toBe("SE");
  });

  it("is every two seconds under somebody who never pauses", () => {
    const set = vi.spyOn(tab, "setItem");
    for (let key = 0; key < 40; key += 1) { keepTyped(QUERY, () => `key ${key}`); vi.advanceTimersByTime(100); }
    expect(set.mock.calls.length).toBe(2);
    expect(typedBefore(QUERY)).toBe("key 39");
  });

  it.each([
    ["left", () => page.dispatchEvent(new Event("pagehide"))],
    ["hidden", () => { doc.visibilityState = "hidden"; doc.dispatchEvent(new Event("visibilitychange")); }],
  ])("is at once when the page is %s", (_, goes) => {
    keepTyped(QUERY, () => SECRET);
    goes();
    expect(typedBefore(QUERY)).toBe(SECRET);
  });

  it("is never once it was used or given up, and what was written goes", () => {
    keepTyped(QUERY, () => SECRET); vi.advanceTimersByTime(400);
    keepTyped(QUERY, () => `${SECRET} `);
    forgetTyped(QUERY);
    page.dispatchEvent(new Event("pagehide")); vi.advanceTimersByTime(5_000);
    expect(readable(tab)).not.toContain("nobody");
  });

  it("is in the tab's store alone", () => {
    keepTyped(QUERY, () => SECRET, true);
    expect(readable(tab)).toContain("nobody else");
    expect(readable(all)).not.toContain("nobody");
  });
});

it("is there again after the page is loaded anew, for its own map only", () => {
  keepTyped(QUERY, () => SECRET); page.dispatchEvent(new Event("pagehide"));
  loadAnew();
  expect(typedBefore(QUERY)).toBe(SECRET);
  expect(typedBefore(["other", "query", ""])).toBeNull();
  expect(typedBefore(["map", "query", "layer"])).toBeNull();
});

describe("nothing of it can be read any more, and nothing comes back,", () => {
  /** A text that is written, and another that still waits to be. */
  const write = () => { keepTyped(QUERY, () => SECRET, true); keepTyped(["map", "tools"], () => SECRET); };
  const gone = () => {
    page.dispatchEvent(new Event("pagehide")); vi.advanceTimersByTime(5_000);
    expect(readable(tab) + readable(all)).not.toContain("nobody");
  };

  it("after the session has ended", () => { write(); closePrivateState(); gone(); openPrivateState("alice", "first"); expect(typedBefore(QUERY)).toBeNull(); gone(); });
  it("after signing out or in on this page", () => { write(); accountChanged(); gone(); });
  it("once another account has the page", () => { write(); loadAnew("bo", "second"); gone(); expect(typedBefore(QUERY)).toBeNull(); });
  it("in the next session of the same account", () => { write(); page.dispatchEvent(new Event("pagehide")); loadAnew("alice", "second"); gone(); expect(typedBefore(QUERY)).toBeNull(); });
  it("on a page that no session stands behind", () => { write(); page.dispatchEvent(new Event("pagehide")); all.removeItem(SESSION_STORAGE_KEY); loadAnew("alice", null); gone(); });
  it("on the sign-in page, before its own script runs, and in the tabs that hear of it", () => {
    write(); page.dispatchEvent(new Event("pagehide"));
    tab.setItem("dezfil-reloads", "kept");
    // The stand-in for the store has its texts behind its methods, a browser's has them as its own names.
    vi.stubGlobal("sessionStorage", new Proxy(tab, { ownKeys: () => keysOf(tab), getOwnPropertyDescriptor: () => ({ configurable: true, enumerable: true }) }));
    all.setItem(ACCOUNT_STORAGE_KEY, "alice");
    new Function(NO_TYPED_TEXT)();
    expect(keysOf(tab)).toContain("dezfil-reloads");
    gone();
    // A tab with a published map has no other way to hear of a session that ran out.
    expect([all.getItem(SESSION_STORAGE_KEY), all.getItem(ACCOUNT_STORAGE_KEY)]).toEqual([null, "alice"]);
  });
  it("on any page, once another tab has signed out", () => {
    write(); page.dispatchEvent(new Event("pagehide"));
    sweepTypedText();
    expect(typed()).toHaveLength(2);
    // What signing out in another tab leaves of the store they share.
    all.removeItem(SESSION_STORAGE_KEY);
    sweepTypedText(); gone();
  });
  it("where another tab has signed out and this one has not heard of it", () => {
    all.removeItem(SESSION_STORAGE_KEY);
    write(); gone();
    expect(typedBefore(QUERY)).toBeNull();
  });
});

it("tells the browser's other tabs that the session is over, and only its own", () => {
  closePrivateState();
  expect(all.getItem(SESSION_STORAGE_KEY)).toBeNull();
  openPrivateState("alice", "first");
  all.setItem(SESSION_STORAGE_KEY, "bo.second");
  closePrivateState();
  expect(all.getItem(SESSION_STORAGE_KEY)).toBe("bo.second");
});

describe("the page goes on as it was", () => {
  it.each([
    ["full", () => { vi.spyOn(tab, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); }); }],
    ["refused", () => { vi.stubGlobal("sessionStorage", undefined); Object.defineProperty(globalThis, "sessionStorage", { configurable: true, get() { throw new DOMException("no", "SecurityError"); } }); }],
    ["missing", () => { vi.stubGlobal("sessionStorage", undefined); }],
  ])("where the store is %s", (_, breaks) => {
    breaks();
    keepTyped(QUERY, () => SECRET, true);
    expect(typedBefore(QUERY)).toBeNull();
    expect(() => { forgetTyped(QUERY); sweepTypedText(); loadAnew(); closePrivateState(); }).not.toThrow();
  });

  it("without the text from before, where the store takes the new one not", () => {
    keepTyped(QUERY, () => "the first half", true);
    vi.spyOn(tab, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    keepTyped(QUERY, () => "the first half and the second", true);
    expect(typedBefore(QUERY)).toBeNull();
  });

  it.each([["another form", JSON.stringify({ v: 0, at: 1, text: SECRET })], ["no form", "{{"], ["nothing", "null"], ["a list", "[]"]])("where %s stands in it", (_, value) => {
    keepTyped(QUERY, () => SECRET, true);
    tab.setItem(typed()[0], value);
    expect(typedBefore(QUERY)).toBeNull();
  });
});

describe("there is a bound", () => {
  it("for one text: a longer one is not kept, nor what it was before", () => {
    keepTyped(QUERY, () => "short", true);
    keepTyped(QUERY, () => "x".repeat(LONGEST), true);
    expect(typed()).toEqual([]);
  });
  it("for several at one place: the longest is left out, and the others stay in their order", () => {
    const texts = [{ of: "a", text: "x".repeat(LONGEST) }, { of: "b", text: "b" }, { of: "c", text: "y".repeat(LONGEST / 2) }, { of: "d", text: "z".repeat(LONGEST / 2 + 1) }, { of: "e", text: "e" }];
    expect(thatFit(texts).map(({ of }) => of)).toEqual(["b", "c", "e"]);
    keepTyped(QUERY, () => thatFit([...texts, { of: "f", text: "w".repeat(LONGEST / 2 - 400) }]), true);
    expect(typed()).toHaveLength(1);
    expect(thatFit([])).toEqual([]);
  });
  const fill = (count: number, text: string) => {
    for (let nth = 0; nth < count; nth += 1) { vi.advanceTimersByTime(1); keepTyped([`map ${nth}`, "query", ""], () => text, true); }
  };
  it("for how many: the oldest make room", () => {
    fill(MOST + 2, "text");
    expect(typed()).toHaveLength(MOST);
    expect([0, 1, 2, MOST + 1].map((nth) => typedBefore([`map ${nth}`, "query", ""]))).toEqual([null, null, "text", "text"]);
  });
  it("for all of them together", () => {
    fill(8, "x".repeat(LONGEST - 1_000));
    expect(readable(tab).length).toBeLessThan(IN_ALL + 1_000);
    expect(typedBefore(["map 7", "query", ""])).not.toBeNull();
  });
});
