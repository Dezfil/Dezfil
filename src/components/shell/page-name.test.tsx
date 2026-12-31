import { act } from "react";
import { readFileSync } from "node:fs";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Account } from "@/lib/metadata/accounts";
import { SETTINGS_TABS } from "../settings/settings-tabs";
import { tabAddress } from "../settings/settings-address";
import { cssBlocks } from "../testing/css-rules";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { HeaderCrumbs, NavLinks, RailSettingsLink, RailUsersLink } from "../NavLinks";
import { UserBadge } from "../UserBadge";
import { ItemNotFound } from "../ItemNotFound";
import { openPrivateState } from "../auth/private-state";
import WorkspaceNotFound from "@/app/(workspace)/not-found";
import { ShellTitle } from "./ShellTitle";
import { namedByTitle } from "./page-name";
import { PlainCrumbTail } from "./PlainCrumbTail";

/**
 * A page says its name once. Where the page has a title, the bar's path is
 * hidden and the side menu says which page is open; everywhere else the bar
 * names it. The path is only hidden: the page of one thing puts its name into
 * a place inside it, and looks for that place while it is drawn.
 */

const page = vi.hoisted(() => ({ path: "/maps" }));
vi.mock("next/navigation", () => ({ usePathname: () => page.path }));

const TITLED = [
  "/projects", "/maps", "/workflows", "/data", "/connections", "/templates", "/users", "/developer",
  "/settings", ...SETTINGS_TABS.map((tab) => tabAddress(tab.id)),
];
const NAMED_BY_BAR = [
  "/", "/sql",
  "/projects/p1", "/maps/m1", "/workflows/w1", "/tables/stops", "/connections/c1", "/connections/new", "/templates/t1",
  // Nothing is there, and the bar still leads back.
  "/users/nobody", "/nowhere", "/settingsish",
];

const nav = () => /<nav[^>]*>/.exec(renderToStaticMarkup(<HeaderCrumbs />))![0];

describe("where a page's name stands", () => {
  it.each(TITLED)("%s: in the page alone", (path) => {
    page.path = path;
    expect(namedByTitle(path)).toBe(true);
    expect(nav()).toContain("hidden");
    expect(renderToStaticMarkup(<HeaderCrumbs />)).toContain('id="header-crumb-slot"');
  });

  it.each(NAMED_BY_BAR)("%s: in the bar", (path) => {
    page.path = path;
    expect(namedByTitle(path)).toBe(false);
    expect(nav()).not.toContain("hidden");
  });

  it("goes from sight too: the row's own display does not win over the attribute", () => {
    const blocks = cssBlocks(readFileSync("src/app/(workspace)/layout.module.css", "utf8"));
    expect(blocks.find((block) => block.selector === ".crumbs[hidden]")?.body).toMatch(/display:\s*none/);
  });
});

describe("a map opened from the list of maps", () => {
  let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>, bar: HostElement;
  beforeEach(() => {
    host = installDomHost();
    vi.stubGlobal("self", { setTimeout: () => 0, clearTimeout: () => {} });
    bar = host.document.createElement("div");
    host.document.body.appendChild(bar);
    root = createRoot(bar as unknown as Element);
  });
  afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); });

  it("finds the place for its name, and the list is left without one", async () => {
    const draw = (path: string, name: string | null) => act(async () => {
      page.path = path;
      root.render(<><HeaderCrumbs />{name && <PlainCrumbTail name={name} />}</>);
    });
    const path = () => bar.querySelector("nav")!;
    await draw("/workflows", null);
    expect(path().hasAttribute("hidden")).toBe(true);
    await draw("/workflows/w1", "Catchments");
    expect(path().hasAttribute("hidden")).toBe(false);
    expect(path().textContent).toBe("Workflows/Catchments");
    await draw("/workflows", null);
    expect(path().hasAttribute("hidden")).toBe(true);
    expect(path().textContent).toBe("Workflows");
  });
});

describe("an address that holds nothing", () => {
  let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>, bar: HostElement;
  beforeEach(() => {
    openPrivateState("ada");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ instanceName: "Berlin Mobility Lab" })));
    vi.stubGlobal("MutationObserver", class { observe() {} disconnect() {} });
    host = installDomHost();
    vi.stubGlobal("self", { setTimeout: () => 0, clearTimeout: () => {} });
    bar = host.document.createElement("div");
    host.document.body.appendChild(bar);
    root = createRoot(bar as unknown as Element);
  });
  afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); });

  it.each<[string, () => React.ReactNode, string, string]>([
    ["/nowhere", () => <WorkspaceNotFound />, "Home/Page not found", "Page not found"],
    ["/maps/gone", () => <ItemNotFound kind="map" />, "Maps/Map not found", "Map not found"],
    ["/connections/gone", () => <ItemNotFound kind="connection" />, "Connections/This connection is no longer available", "This connection is no longer available"],
  ])("%s says so in the bar, after the way back, and in the browser's tab", async (path, Page, inBar, inTab) => {
    page.path = path;
    // The bar stands before the page does.
    await act(async () => root.render(<><HeaderCrumbs /><ShellTitle /></>));
    await act(async () => root.render(<><HeaderCrumbs /><ShellTitle />{Page()}</>));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(bar.querySelector("nav")!.textContent).toBe(inBar);
    expect(document.title).toMatch(new RegExp(`^${inTab} · `));
  });
});

describe("the side menu for a screen reader", () => {
  const ada = { id: "one", name: "Ada Okafor", email: "ada@example.test", isAdmin: true } as Account;
  const marks = (path: string) => {
    page.path = path;
    const html = renderToStaticMarkup(<><NavLinks /><RailUsersLink /><RailSettingsLink /><UserBadge account={ada} /></>);
    return [...html.matchAll(/<a [^>]*>/g)].map(([tag]) => tag).filter((tag) => tag.includes("aria-current"))
      .map((tag) => [/href="([^"]*)"/.exec(tag)![1], /aria-current="([^"]*)"/.exec(tag)![1]]);
  };

  it.each([
    ["/", "/"], ["/projects", "/projects"], ["/maps", "/maps"], ["/workflows", "/workflows"], ["/data", "/data"],
    ["/connections", "/connections"], ["/sql", "/sql"], ["/templates", "/templates"], ["/users", "/users"],
    ["/settings/limits", "/settings"], ["/settings/account", "/settings/account"],
  ])("on %s names %s as the open page, and no other", (path, row) => {
    expect(marks(path)).toEqual([[row, "page"]]);
  });

  it.each([
    ["/maps/m1", "/maps"], ["/tables/stops", "/data"], ["/connections/new", "/connections"], ["/projects/p1", "/projects"],
  ])("on %s says that the page belongs to %s", (path, row) => {
    expect(marks(path)).toEqual([[row, "true"]]);
  });

  it("names nothing on the API reference, which has no row", () => {
    expect(marks("/developer")).toEqual([]);
  });
});
