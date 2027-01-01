import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installStores, readable } from "../testing/browser-store";
import { ACCOUNT_CHANGED_EVENT, ACCOUNT_STORAGE_KEY, accountChanged, SESSION_STORAGE_KEY } from "./private-state";
import { watchPrivateWorkspace } from "./private-workspace";
import { keepTyped, typedBefore, type TypedPlace } from "./typed-text";

/**
 * What is typed in a map and kept in the tab, by what ends the page: a page
 * that is loaded anew in the same session finds it, and every end of the
 * session takes it out of the tab, as it takes it out of the page's memory.
 */

const QUERY: TypedPlace = ["map", "query", ""];
const SECRET = "SELECT 'nobody else reads this'";
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
class Channel extends EventTarget {
  static all = new Set<Channel>();
  constructor() { super(); Channel.all.add(this); }
  postMessage(data: unknown) { for (const other of Channel.all) if (other !== this) other.dispatchEvent(Object.assign(new Event("message"), { data })); }
  close() { Channel.all.delete(this); }
}

let all: Storage, tab: Storage;
let win: EventTarget & { location: { origin: string; href: string; replace: ReturnType<typeof vi.fn> }; fetch: typeof fetch };
let doc: EventTarget & { documentElement: { hidden: boolean; toggleAttribute: () => void }; visibilityState: string; title: string };
let named: () => Response;
let dispose: (() => void) | undefined;

/** A document of its own: it is served to a session, and asks who that is. */
async function load(session = "first", account = "alice") {
  dispose?.();
  win = Object.assign(new EventTarget(), { location: { origin: "http://instance.test", href: "http://instance.test/maps/map", replace: vi.fn() }, scrollTo: () => {}, fetch: vi.fn<typeof fetch>(async () => named()) });
  doc = Object.assign(new EventTarget(), { documentElement: { hidden: false, toggleAttribute: vi.fn() }, visibilityState: "visible", title: "A map" });
  vi.stubGlobal("window", win); vi.stubGlobal("document", doc);
  dispose = watchPrivateWorkspace(account, () => {}, undefined, undefined, session);
  await flush();
}
const leave = () => win.dispatchEvent(new Event("pagehide"));
beforeEach(async () => {
  ({ all, tab } = installStores());
  vi.stubGlobal("BroadcastChannel", Channel);
  named = () => Response.json({ account: { id: "alice" } });
  await load();
  keepTyped(QUERY, () => SECRET, true);
  expect(readable(tab)).toContain("nobody else");
});
afterEach(() => { dispose?.(); dispose = undefined; Channel.all.clear(); vi.unstubAllGlobals(); });

it("is there after a reload, and after the browser has shown a page again that it had put away", async () => {
  leave(); await load();
  expect(typedBefore(QUERY)).toBe(SECRET);
  leave(); win.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
  // This document is over, and the next one asks the server first.
  expect(win.location.replace).toHaveBeenCalledOnce();
  expect(typedBefore(QUERY)).toBeNull();
  await load();
  expect(typedBefore(QUERY)).toBe(SECRET);
});

it("is gone from a page that was put away while another tab signed out", () => {
  leave();
  all.removeItem(SESSION_STORAGE_KEY); all.setItem(ACCOUNT_STORAGE_KEY, "");
  win.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
  expect(readable(tab)).not.toContain("nobody");
});

describe("is out of the tab at once", () => {
  const storage = (key: string | null) => win.dispatchEvent(Object.assign(new Event("storage"), { key }));
  it.each<[string, () => unknown]>([
    ["when this page signs out", () => accountChanged()],
    ["when another tab signs out or in, by the store they share", () => storage(ACCOUNT_STORAGE_KEY)],
    ["when the store they share is emptied", () => storage(null)],
    ["when another tab signs out or in, by its message", () => new Channel().postMessage("changed")],
    ["when the page hears that the account has changed", () => win.dispatchEvent(new Event(ACCOUNT_CHANGED_EVENT))],
    ["when the server refuses a request for want of a session", () => { named = () => new Response(null, { status: 401 }); return win.fetch("/api/maps").catch(() => {}); }],
    ["when the page is looked at again and the session is over", () => { named = () => new Response(null, { status: 401 }); win.dispatchEvent(new Event("focus")); }],
    ["when the page is looked at again and is somebody else's", () => { named = () => Response.json({ account: { id: "bo" } }); doc.dispatchEvent(new Event("visibilitychange")); }],
  ])("%s", async (_, ends) => {
    // One more is on its way to the store.
    keepTyped(["map", "tools"], () => SECRET);
    await ends(); await flush();
    expect(readable(tab)).not.toContain("nobody");
    leave(); await new Promise((resolve) => setTimeout(resolve, 0));
    expect(readable(tab) + readable(all)).not.toContain("nobody");
    expect(typedBefore(QUERY)).toBeNull();
  });
});

it.each([["another account", "second", "bo"], ["a later session of the same account", "second", "alice"]])("is never there for %s", async (_, session, account) => {
  leave();
  named = () => Response.json({ account: { id: account } });
  await load(session, account);
  expect(typedBefore(QUERY)).toBeNull();
  expect(readable(tab)).not.toContain("nobody");
});

it("stays while the server gives no answer about the session", async () => {
  leave();
  named = () => new Response(null, { status: 503 });
  await load();
  expect(readable(tab)).toContain("nobody else");
});
