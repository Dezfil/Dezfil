import { act, type ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openPrivateState } from "../auth/private-state";
import { HostElement } from "../testing/dom-host";
import { mountForm } from "../testing/field-host";
import { storageReadFixture, storedRead } from "./read-fixture";
import { SettingsFrame } from "./SettingsFrame";

/**
 * Settings in a window of a phone's size: the column of tabs is one row that
 * names the tab on screen. It opens the list with the search at its head, and
 * a pick puts the list away, so that what was picked is what one sees.
 */

const nav = vi.hoisted(() => ({ pathname: "/settings/account", hash: "", push: (() => {}) as (address: string) => void }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ replace: (address: string) => { nav.pathname = address.split("#")[0]; }, push: (address: string) => nav.push(address), prefetch: () => {}, refresh: () => {} }),
}));
// The router's own step, on the element a reader presses.
vi.mock("next/link", () => ({
  default: ({ scroll, onClick, ...rest }: ComponentProps<"a"> & { href: string; scroll?: boolean }) => <a data-scroll={scroll} onClick={(event) => { onClick?.(event); nav.push(rest.href); }} {...rest} />,
}));

Object.assign(HostElement.prototype, { scrollIntoView() {} });

let form: ReturnType<typeof mountForm>;
const size = (width: number, height: number) => Object.assign(form.document.documentElement, { clientWidth: width, clientHeight: height });
const memory = () => {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
};

beforeEach(() => {
  nav.pathname = "/settings/account"; nav.hash = "";
  nav.push = (address) => { [nav.pathname] = address.split("#"); nav.hash = address.includes("#") ? `#${address.split("#")[1]}` : ""; };
  vi.stubGlobal("sessionStorage", memory()); vi.stubGlobal("localStorage", memory());
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/api/account") return Response.json({ account: { id: "ada", name: "Ada Okafor", email: "ada@example.test", sqlName: "ada", isAdmin: true } });
    if (url === "/api/config") return Response.json({ externalSignIn: { enabled: false }, passwordMin: 8 });
    if (url === "/api/instance/settings") return Response.json(storedRead({ instanceName: "Atlas" }));
    if (url === "/api/auth/entry") return Response.json({ instanceName: "Atlas", signInMessage: "", lostPasswordContact: "", landingPage: "home", setupRequired: false });
    if (url === "/api/account/tokens") return Response.json({ tokens: [] });
    if (url === "/api/settings") return Response.json({ displayName: "Ada Okafor", instanceName: null, viewPrefs: {}, sourceGrouping: "kind", look: {} });
    if (url === "/api/assistant") return Response.json({ enabled: false, reason: "No model key is set." });
    if (url === "/api/health") return Response.json({ status: "ok" });
    if (url === "/api/instance/storage") return Response.json(storageReadFixture());
    if (url === "/api/palettes") return Response.json({ custom: [] });
    return Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });
  }));
  openPrivateState("ada");
  form = mountForm();
  size(390, 844);
  Object.assign(form.document.defaultView!, {
    matchMedia: () => ({ matches: true }),
    location: { get hash() { return nav.hash; }, get pathname() { return nav.pathname; }, get href() { return `https://dezfil.example${nav.pathname}${nav.hash}`; }, origin: "https://dezfil.example" },
    history: { state: null, pushState: () => {}, replaceState: () => {}, back: () => {}, go: () => {} },
  });
});
afterEach(() => { form.unmount(); vi.unstubAllGlobals(); });

/** Until what is read has come: the reads take their own few turns. */
const until = async (there: () => boolean) => { for (let i = 0; i < 10 && !there(); i++) await form.settle(); };
const show = async () => { await form.render(<SettingsFrame />); await form.settle(); await until(() => form.all("nav").length > 0); };
const column = () => form.one("nav");
const row = () => column().querySelector("button[aria-expanded]")!;
const links = () => column().querySelectorAll("a").map((a) => a.textContent);
const press = async (target: ReturnType<typeof row>) => { await form.press(target); await show(); };
const link = (name: string) => column().querySelectorAll("a").find((a) => a.textContent === name)!;
const search = async (query: string) => {
  await form.type(column().querySelector("input")!, query);
  await until(() => form.all("h2").some((h2) => /results? for/.test(h2.textContent)));
};
const hit = (name: string) => form.one('[id="settings-search-heading"]').parentElement!.querySelectorAll("button").find((b) => b.textContent.includes(name))!;

describe("Settings on a phone", () => {
  it("names the tab on screen in one row, and keeps the list until it is asked for", async () => {
    await show();
    expect(form.document.body.getAttribute("data-phone-page")).toBe("beside");
    expect(row().textContent).toBe("Account");
    expect(row().getAttribute("aria-expanded")).toBe("false");
    expect(links()).toEqual([]);
    await press(row());
    expect(row().getAttribute("aria-expanded")).toBe("true");
    expect(form.one(`[id="${row().getAttribute("aria-controls")}"]`)).toBeTruthy();
    expect(links()).toHaveLength(14);
    expect(link("Account").getAttribute("aria-current")).toBe("page");
    expect(column().querySelector('input[aria-label="Search settings"]')).toBeTruthy();
    await press(row());
    expect(links()).toEqual([]);
  });

  it("puts the list away with a pick, and names the tab that was picked", async () => {
    await show(); await press(row());
    await press(link("Limits"));
    expect(nav.pathname).toBe("/settings/limits");
    expect(links()).toEqual([]);
    expect(row().textContent).toBe("Limits");
    // The link that had the focus is gone, and the row has it.
    expect(form.document.activeElement).toBe(row());
    expect(form.all("[data-tab]").filter((tab) => tab.getAttribute("hidden") === null).map((tab) => tab.getAttribute("data-tab"))).toEqual(["limits"]);
  });

  it("puts the list away on the tab that is on screen already", async () => {
    await show(); await press(row());
    await press(link("Account"));
    expect(links()).toEqual([]);
  });

  it("puts the list away with Escape, and gives the row the focus", async () => {
    await show(); await press(row());
    link("Maps").focus();
    expect(await form.pressKey("Escape")).toBe(true);
    expect(links()).toEqual([]);
    expect(form.document.activeElement).toBe(row());
  });

  it("answers a search right under its field, with the tabs out of the way, and puts it away with the pick", async () => {
    await show(); await press(row());
    await search("password");
    expect(links()).toEqual([]);
    expect(form.one('[id="settings-search-heading"]').textContent).toContain("password");
    await press(hit("Change password"));
    expect(row().getAttribute("aria-expanded")).toBe("false");
    expect(form.all('[id="settings-search-heading"]')).toHaveLength(0);
  });

  it("ends a search when the list is closed, so that its answer does not stand alone", async () => {
    await show(); await press(row()); await search("password");
    await press(row());
    expect(form.all('[id="settings-search-heading"]')).toHaveLength(0);
    await press(row());
    expect(links()).toHaveLength(14);
  });

  it("shows the way to the Users page that a search found", async () => {
    await show(); await press(row()); await search("users");
    await press(hit("Users"));
    expect(link("Users").getAttribute("data-marked")).not.toBeNull();
  });

  it("keeps the field over the answer of a search that was there as the window got narrow", async () => {
    size(1280, 720);
    await show(); await search("password");
    size(390, 844);
    await act(async () => { (form.document.defaultView as unknown as { dispatchEvent: (e: object) => void }).dispatchEvent({ type: "resize" }); });
    expect(form.all('[id="settings-search-heading"]')).toHaveLength(1);
    expect(row().getAttribute("aria-expanded")).toBe("true");
    expect(column().querySelector("input")!.value).toBe("password");
    // An empty field has the tabs under it again.
    await form.type(column().querySelector("input")!, "");
    expect(form.all('[id="settings-search-heading"]')).toHaveLength(0);
    expect(links()).toHaveLength(14);
    await press(row());
    expect(links()).toEqual([]);
  });

  it("is the whole column in a wide window", async () => {
    size(1280, 720);
    await show();
    expect(column().querySelectorAll("button[aria-expanded]")).toHaveLength(0);
    expect(links()).toHaveLength(14);
    expect(form.document.body.getAttribute("data-phone-page")).toBeNull();
    // Turned narrow and wide again, the tab stays.
    size(390, 844);
    await act(async () => { (form.document.defaultView as unknown as { dispatchEvent: (e: object) => void }).dispatchEvent({ type: "resize" }); });
    expect(row().textContent).toBe("Account");
  });
});
