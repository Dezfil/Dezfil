import { type MouseEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Account } from "@/lib/metadata/accounts";
import { AccountRailView } from "./AccountRail";
import { UserBadge } from "./UserBadge";
import { NavLinks, RailSettingsLink, sectionFor } from "./NavLinks";
import { conversation, LOCATOR_KEY } from "./builder/assistant/conversation-store";
import { SQL_KEYS, readStored, writeStored } from "./sql/sql-storage";
import { openPrivateState } from "./auth/private-state";

const controls = vi.hoisted(() => ({ signOut: undefined as ((event: MouseEvent<HTMLButtonElement>) => void) | undefined }));
vi.mock("./ui/IconButton", async original => {
  const { IconButton } = await original<typeof import("./ui/IconButton")>();
  return { IconButton: (props: Parameters<typeof IconButton>[0]) => {
    if (props.action === "Sign out") controls.signOut = props.onClick;
    return <IconButton {...props} />;
  } };
});
beforeEach(() => openPrivateState("one"));
afterEach(() => { vi.unstubAllGlobals(); navigation.pathname = "/settings"; });
const navigation = vi.hoisted(() => ({ pathname: "/settings" }));
vi.mock("next/navigation", () => ({ usePathname: () => navigation.pathname }));
const account = { id: "one", name: "Frida Merian", email: "frida@example.test", isAdmin: true } as Account;

describe("the account rail", () => {
  it("takes the avatar to the Account card and names the signed-in person", () => {
    const html = renderToStaticMarkup(<UserBadge account={account} />);
    expect(html).toContain('href="/settings/account"');
    expect(html).toContain('aria-label="Frida Merian, account"');
    expect(html).toContain(">FM<");
  });
  it("draws the person's picture in the avatar by its version, over their first two initials until it loads", () => {
    const html = renderToStaticMarkup(<UserBadge account={{ ...account, name: "Ada Byron King", sqlName: "ada_byron_king", pictureVersion: "p1" }} />);
    expect(html).toContain('src="/api/accounts/ada_byron_king/picture?v=p1"');
    expect(html).toContain('alt=""');
    expect(html).toContain(">AB<");
  });
  it("draws the initials alone, asking for no picture, while the person has none", () => {
    const html = renderToStaticMarkup(<UserBadge account={{ ...account, sqlName: "frida_merian" }} />);
    expect(html).toContain(">FM<");
    expect(html).not.toContain("<img");
  });
  it("names the person without their email, which Account shows", () => {
    expect(renderToStaticMarkup(<UserBadge account={account} />)).not.toContain("frida@example.test");
  });
  it("marks the person's row on the Account tab and Settings on every other tab, never both", () => {
    const marked = (html: string) => html.includes("data-active");
    for (const [pathname, own, settings] of [
      ["/settings/account", true, false],
      ["/settings/limits", false, true],
      ["/settings/appearance", false, true],
      ["/settings", false, true],
      ["/maps", false, false],
    ] as const) {
      navigation.pathname = pathname;
      expect(marked(renderToStaticMarkup(<UserBadge account={account} />)), pathname).toBe(own);
      expect(marked(renderToStaticMarkup(<RailSettingsLink />)), pathname).toBe(settings);
    }
  });
  it("offers an independently named sign-out action without an account menu", () => {
    const html = renderToStaticMarkup(<UserBadge account={account} />);
    expect(html).toContain('aria-label="Sign out"');
    expect(html).not.toContain('role="menu"');
  });
  it("recognizes the Users destination for the breadcrumb and browser title", () => {
    expect(sectionFor("/users")).toMatchObject({ href: "/users", label: "Users" });
  });
  it("names the API reference page for the breadcrumb and browser title, with no rail entry", () => {
    expect(sectionFor("/developer")).toMatchObject({ href: "/developer", label: "API reference" });
    const rail = renderToStaticMarkup(<NavLinks />);
    expect(rail).not.toContain('href="/developer"');
    expect(rail).not.toContain("Developer");
  });
  it("reveals Users only for a loaded admin beside Settings", () => {
    const admin = renderToStaticMarkup(<AccountRailView account={account} />);
    expect(admin).toContain('href="/users"');
    expect(admin.indexOf('href="/users"')).toBeLessThan(admin.indexOf('href="/settings"'));
    for (const value of [null, { ...account, isAdmin: false }]) {
      const html = renderToStaticMarkup(<AccountRailView account={value} />);
      expect(html).not.toContain('href="/users"');
      expect(html).toContain('href="/settings/account"');
      expect(html).toContain('aria-label="Sign out"');
    }
  });
  it("offers the operator's help after Docs and the sign-in service above the person's row, each only where it is named", () => {
    const help = "https://maps.example/help", service = "https://door.example/";
    const hrefs = (links?: { help: string | null; service: string | null }) =>
      [...renderToStaticMarkup(<AccountRailView account={account} links={links} />).matchAll(/href="([^"]*)"/g)].map(match => match[1]);
    const plain = hrefs();
    expect(hrefs({ help: null, service: null })).toEqual(plain);
    const [users, docs, settings, person] = plain;
    expect(plain).toHaveLength(4);
    expect(hrefs({ help, service: null })).toEqual([users, docs, help, settings, person]);
    expect(hrefs({ help: null, service })).toEqual([users, docs, settings, service, person]);
    expect(hrefs({ help, service })).toEqual([users, docs, help, settings, service, person]);
  });
  it("offers both to a member too, in a tab of their own that tells the page nothing of where it was opened", () => {
    const html = renderToStaticMarkup(<AccountRailView account={{ ...account, isAdmin: false }}
      links={{ help: "https://maps.example/help", service: "https://door.example/" }} />);
    const rows = [...html.matchAll(/<a ([^>]*data-operator[^>]*)>(.*?)<\/a>/g)];
    expect(rows.map(([, , inner]) => inner.replace(/<[^>]*>/g, "").trim())).toEqual(["Help", "Manage account"]);
    for (const [, attrs] of rows) {
      expect(attrs).toContain('target="_blank"');
      expect(attrs).toContain('rel="noreferrer"');
    }
  });
  it("ends the session before a full navigation discards account state", async () => {
    const replace = vi.fn(), request = vi.fn(async () => Response.json({ signedOut: true }));
    vi.stubGlobal("fetch", request); vi.stubGlobal("window", { location: { replace, origin: "http://instance.test" }, dispatchEvent: vi.fn() });
    renderToStaticMarkup(<UserBadge account={account} />);
    await controls.signOut?.({} as MouseEvent<HTMLButtonElement>);
    expect(request).toHaveBeenCalledWith("/api/auth/sign-out", { method: "POST", cache: "no-store" });
    expect(replace).toHaveBeenCalledWith("http://instance.test/sign-in");
  });
  it("goes on to the sign-in service's own sign-out by a form post, once the session is over and everything private is let go", async () => {
    const steps: string[] = [], form = { method: "", action: "", hidden: false, submit: () => { steps.push(`${form.method} ${form.action}`); } };
    const window = { location: { replace: (to: string) => { steps.push(`replace ${to}`); }, origin: "http://instance.test" }, dispatchEvent: (event: Event) => { steps.push(event.type); return true; } } as Record<string, unknown>;
    window.top = window; window.self = window;
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", { querySelector: () => null, createElement: () => form, body: { append: (added: unknown) => { steps.push(added === form ? "append" : "?"); } } });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { steps.push(url); return Response.json({ signedOut: true, signOutUrl: "https://door.example/sign-out/maps" }); }));
    renderToStaticMarkup(<UserBadge account={account} />);
    await controls.signOut?.({} as MouseEvent<HTMLButtonElement>);
    // The form last: another tab's word that the account changed begins a reload, and the later navigation is the one that stands.
    expect(steps).toEqual(["/api/auth/sign-out", "dezfil:account-changed", "append", "post https://door.example/sign-out/maps"]);
    expect(form.hidden).toBe(true);
    // Shown inside another page, the service would not be drawn and that page would lose its place: the instance's own page, as ever.
    steps.length = 0; window.top = {};
    await controls.signOut?.({} as MouseEvent<HTMLButtonElement>);
    expect(steps).toEqual(["/api/auth/sign-out", "dezfil:account-changed", "replace http://instance.test/sign-in"]);
  });
  it("keeps the current screen when the server refuses sign-out", async () => {
    const replace = vi.fn();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { code: "unavailable", message: "Please try again." } }, { status: 503 })));
    vi.stubGlobal("window", { location: { replace, origin: "http://instance.test" }, dispatchEvent: vi.fn() });
    renderToStaticMarkup(<UserBadge account={account} />);
    await controls.signOut?.({} as MouseEvent<HTMLButtonElement>);
    expect(replace).not.toHaveBeenCalled();
  });
  it("clears private drafts and assistant receipts and aborts their flight on sign-out", async () => {
    const values = new Map<string, string>();
    const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key), key: (index: number) => [...values.keys()][index] ?? null, get length() { return values.size; } };
    vi.stubGlobal("localStorage", storage); vi.stubGlobal("sessionStorage", storage);
    vi.stubGlobal("window", { location: { assign: vi.fn(), replace: vi.fn(), origin: "http://instance.test" }, dispatchEvent: vi.fn() });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ signedOut: true })));
    writeStored(SQL_KEYS.draft, { text: "SELECT private_sentinel FROM roads" });
    writeStored(SQL_KEYS.history, ["private_sentinel"]);
    const flight = new AbortController();
    conversation.active = { id: "private-receipt", message: "private_sentinel" };
    conversation.flight = flight; conversation.set({ input: "private_sentinel" });
    renderToStaticMarkup(<UserBadge account={account} />);
    await controls.signOut?.({} as MouseEvent<HTMLButtonElement>);
    expect(readStored(SQL_KEYS.draft, null)).toBeNull();
    expect(readStored(SQL_KEYS.history, null)).toBeNull();
    expect(values.has(LOCATOR_KEY)).toBe(false);
    expect(values.has(SQL_KEYS.draft)).toBe(false);
    expect(values.has(SQL_KEYS.history)).toBe(false);
    expect(conversation.get().input).toBe("");
    expect(flight.signal.aborted).toBe(true);
    writeStored(SQL_KEYS.draft, "late private result");
    conversation.active = { id: "late-ticket", message: "late private result" };
    conversation.set({ input: "late private result" });
    expect(values.has(SQL_KEYS.draft)).toBe(false);
    expect(values.has(LOCATOR_KEY)).toBe(false);
    expect(conversation.get().input).toBe("");
  });
});
