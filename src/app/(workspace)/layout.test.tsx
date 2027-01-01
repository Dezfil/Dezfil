import type { Database } from "better-sqlite3";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as metadata from "@/lib/metadata/db";
import * as preferences from "@/lib/metadata/account-preferences";
import { defaultLook } from "@/lib/look";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import { AccountRail } from "@/components/AccountRail";
import { OtherTabsLook } from "@/components/look/OtherTabsLook";
import { ForgetTemplateFilter } from "@/components/templates/ForgetTemplateFilter";
import { KeptTextWatch } from "@/components/auth/KeptTextWatch";
import { NO_TYPED_TEXT } from "@/components/auth/no-typed-text";
import { PrivateWorkspace } from "@/components/auth/PrivateWorkspace";
import * as external from "@/lib/auth/external-sign-in/config";
import { sessionName } from "@/lib/auth/page-session";
import { DezfilDocument } from "../document";
import AcceptPage from "../(entry)/accept/page";
import ArrivePage from "../(entry)/arrive/page";
import SetupPage from "../(entry)/setup/page";
import SignInPage from "../(entry)/sign-in/page";
import EntryLayout from "../(entry)/layout";
import PublishedLayout from "../v/layout";
import RenderLayout from "../render/layout";
import RenderNotFound from "../render/not-found";
import RenderRootPage from "../render/page";
import RenderMissingPage from "../render/[id]/[...missing]/page";
import PublishedRootPage from "../v/page";
import PublishedMissingPage from "../v/[token]/[...missing]/page";
import WorkspaceLayout from "./layout";
import { PreviewBasemapProvider, usePreviewGround } from "@/components/map/preview-basemap";
import GlobalNotFound from "../global-not-found";
import WorkspaceNotFound from "./not-found";
import { pageLook } from "./page-look";

/**
 * The look is served with the workspace's document: the workspace root
 * stamps the signed-in account's picks on `<html>` as attributes in the
 * markup itself, and no other root does. A read that fails yields Dezfil's
 * default look, never a refused page and never another account's look.
 */

vi.mock("next/font/google", () => {
  const face = (name: string) => () => ({ variable: `font-${name}`, className: name, style: {} });
  return { Archivo: face("archivo"), DM_Mono: face("dm-mono"), Gabarito: face("gabarito"),
    IBM_Plex_Mono: face("plex-mono"), Inter: face("inter") };
});
const who = vi.hoisted(() => ({ account: "ada", db: null as unknown, absent: null as string | null, asked: [] as Headers[] }));
vi.mock("next/headers", () => ({
  headers: async () => {
    const { headers } = testAccountRequest(new Request("http://instance.test/maps"), who.db as Database, who.account);
    if (who.absent) headers.set("x-dezfil-absent-kind", who.absent);
    who.asked.push(headers);
    return headers;
  },
}));

let db: Database;
beforeEach(() => {
  db = metadata.open(":memory:");
  who.db = db;
  vi.spyOn(metadata, "metadataDb").mockReturnValue(db);
  for (const id of ["ada", "bea"]) testAccountScope(db, id);
});
afterEach(() => { vi.restoreAllMocks(); db.close(); });

type Document = ReactElement<{ look?: Record<string, string>; children: ReactNode }>;
async function workspaceDocument(account: string) {
  who.account = account;
  return (await WorkspaceLayout({ children: <p>page</p> })) as Document;
}
/** The served `<html>` start tag, as the markup carries it. */
const htmlTag = (element: ReactElement) => /<html[^>]*>/.exec(renderToStaticMarkup(element))![0];
const damage = (account: string) => db.prepare(
  "INSERT INTO account_preferences (account_id, view_prefs, updated_at) VALUES (?, ?, 'damaged')").run(account, "{\"look\": {");
/** A look kept by an earlier version, written as that version stored it. */
const kept = (account: string, look: Record<string, string>) => db.prepare(
  "INSERT INTO account_preferences (account_id, view_prefs, updated_at) VALUES (?, ?, 'kept')").run(account, JSON.stringify({ look }));

describe("what the workspace root hands every preview map", () => {
  afterEach(() => vi.unstubAllEnvs());
  const Preview = () => <output>{String(usePreviewGround().url)}</output>;
  /** What stands around the page's own content, its previews among it. */
  const around = (node: ReactNode, page: ReactNode): ReactElement[] => {
    if (Array.isArray(node)) return node.map((child) => around(child, page)).find((path) => path.length) ?? [];
    if (!node || typeof node !== "object" || !("props" in node)) return [];
    const element = node as ReactElement<{ children?: ReactNode }>;
    if (element === page) return [element];
    const rest = around(element.props.children, page);
    return rest.length ? [element, ...rest] : [];
  };
  /** The style a preview on a page would stand on in the light theme. */
  const stood = async () => {
    const page = <Preview />;
    const provider = around(await WorkspaceLayout({ children: page }), page).find((element) => element.type === PreviewBasemapProvider)!;
    return /<output>(.*?)<\/output>/.exec(renderToStaticMarkup(provider))![1];
  };

  it("is the host the operator names for the built-in styles, else the deployment's own style, and nothing for an unusable host", async () => {
    vi.stubEnv("DEZFIL_BASEMAP_URL", undefined);
    vi.stubEnv("DEZFIL_BUILT_IN_BASEMAPS_URL", "https://maps.example");
    expect(await stood()).toBe("https://maps.example/styles/positron");
    vi.stubEnv("DEZFIL_BUILT_IN_BASEMAPS_URL", "ftp://maps.example");
    expect(await stood()).toBe("null");
    vi.stubEnv("DEZFIL_BASEMAP_URL", "https://tiles.internal/style.json");
    expect(await stood()).toBe("https://tiles.internal/style.json");
  });

  it("reaches no preview outside it, which then stands on the plain background", () => {
    expect(renderToStaticMarkup(<Preview />)).toBe("<output>null</output>");
  });
});

describe("the workspace root", () => {
  it("has on every page what forgets the filter of the templates", async () => {
    const holds = (node: ReactNode): boolean => Array.isArray(node) ? node.some(holds)
      : isValidElement<{ children?: ReactNode }>(node) && (node.type === ForgetTemplateFilter || holds(node.props.children));
    expect(holds(await workspaceDocument("ada"))).toBe(true);
  });
  it("hands the side menu the operator's links", async () => {
    /** The rail's own part in the served tree, found by its component. */
    const find = (node: ReactNode): { links: unknown } | null => {
      if (Array.isArray(node)) return node.map(find).find(Boolean) ?? null;
      if (!isValidElement<{ children?: ReactNode; links?: unknown }>(node)) return null;
      return node.type === AccountRail ? { links: node.props.links } : find(node.props.children);
    };
    const rail = (document: Document) => find(document)?.links;
    try {
      vi.stubEnv("DEZFIL_HELP_URL", undefined);
      expect(rail(await workspaceDocument("ada"))).toEqual({ help: null, service: null });
      vi.stubEnv("DEZFIL_HELP_URL", "https://maps.example/help");
      expect(rail(await workspaceDocument("ada"))).toEqual({ help: "https://maps.example/help", service: null });
    } finally { vi.unstubAllEnvs(); }
  });

  it("listens for the browser's other tabs itself, whatever the page in it shows", async () => {
    const count = (node: ReactNode): number => Array.isArray(node) ? node.reduce<number>((sum, child) => sum + count(child), 0)
      : isValidElement<{ children?: ReactNode }>(node) ? (node.type === OtherTabsLook ? 1 : 0) + count(node.props.children) : 0;
    expect(count(await workspaceDocument("ada"))).toBe(1);
  });

  it("serves the signed-in account's look on <html>, only the picks that differ from the default", async () => {
    preferences.mergeAccountLook("ada", { color: "harbor", rail: "open", corners: "rounded" }, db);
    const document = await workspaceDocument("ada");
    expect(document.type).toBe(DezfilDocument);
    expect(document.props.look).toEqual({ "data-look-color": "harbor", "data-look-rail": "open" });
    const tag = htmlTag(document);
    expect(tag).toContain('data-look-color="harbor"');
    expect(tag).toContain('data-look-rail="open"');
    expect(tag).not.toContain("data-look-corners");
  });

  it("serves Liquid as the Panels pick alone, and a kind of surface an account kept from before stamps nothing", async () => {
    // Liquid once reached a chosen set of surfaces, each kept with the
    // account; such a value may still be stored, and is no longer read.
    kept("ada", { panels: "liquid", liquidMap: "off", liquidDialogs: "on" });
    const liquid = await workspaceDocument("ada");
    expect(liquid.props.look).toEqual({ "data-look-panels": "liquid" });
    expect(htmlTag(liquid)).toContain('data-look-panels="liquid"');
    expect(htmlTag(liquid)).not.toContain("data-look-liquid");
    preferences.mergeAccountLook("ada", { panels: "paper" }, db);
    const paper = await workspaceDocument("ada");
    expect(paper.props.look).toEqual({ "data-look-panels": "paper" });
    expect(htmlTag(paper)).not.toContain("data-look-liquid");
  });

  it("serves no look attribute for an account that never picked, beside one that did", async () => {
    preferences.mergeAccountLook("ada", { color: "slate", font: "system" }, db);
    const document = await workspaceDocument("bea");
    expect(document.props.look).toEqual({});
    expect(htmlTag(document)).not.toContain("data-look-");
  });

  it("serves the default look when the account's preferences cannot be read, never another account's", async () => {
    preferences.mergeAccountLook("ada", { color: "heather", background: "hex" }, db);
    damage("bea");
    expect(() => preferences.accountLook("bea", db)).toThrow();
    const document = await workspaceDocument("bea");
    expect(document.props.look).toEqual({});
    expect(htmlTag(document)).not.toContain("data-look-");
    // The account that can be read is still served its own.
    expect((await workspaceDocument("ada")).props.look).toEqual({ "data-look-color": "heather", "data-look-background": "hex" });
  });

  it("reads the look of the admitted account alone, and a read that throws yields the default", async () => {
    const read = vi.spyOn(preferences, "accountLook").mockImplementation(() => { throw new Error("store unavailable"); });
    expect((await workspaceDocument("bea")).props.look).toEqual({});
    expect(read.mock.calls.map(([account]) => account)).toEqual(["bea"]);
    expect(pageLook("ada", () => { throw new Error("store unavailable"); })).toEqual({});
    expect(pageLook("ada", () => ({ ...defaultLook(), color: "harbor" }))).toEqual({ "data-look-color": "harbor" });
  });
});

describe("the other roots", () => {
  it.each([["the entry screens", EntryLayout], ["a published page", PublishedLayout], ["the render route", RenderLayout]])(
    "serve %s with no look, whatever the signed-in account picked", (_label, Layout) => {
      preferences.mergeAccountLook("ada", { color: "harbor", contrast: "more" }, db);
      const markup = renderToStaticMarkup(Layout({ children: <p>page</p> }));
      expect(markup).toMatch(/^<html[^>]*>(<head><\/head>)?<body>/);
      expect(markup).not.toContain("data-look-");
    });

  it("keep the remembered theme's boot everywhere but on a published page", () => {
    const boot = 'localStorage.getItem("dezfil-theme")';
    expect(renderToStaticMarkup(EntryLayout({ children: null }))).toContain(boot);
    expect(renderToStaticMarkup(RenderLayout({ children: null }))).toContain(boot);
    expect(renderToStaticMarkup(PublishedLayout({ children: null }))).not.toContain(boot);
    expect(renderToStaticMarkup(<DezfilDocument>{null}</DezfilDocument>)).toContain(boot);
  });
});

/** What is typed in a map and not saved is kept in the tab for the session it
 * was typed in, and every root has its part in that it goes with it. */
describe("text that is typed and not saved", () => {
  const all = (node: ReactNode): ReactElement<{ children?: ReactNode }>[] => Array.isArray(node) ? node.flatMap(all)
    : isValidElement<{ children?: ReactNode }>(node) ? [node, ...all(node.props.children)] : [];
  const watches = (document: ReactElement<{ children?: ReactNode }>) =>
    all((document.type as (props: object) => ReactElement)(document.props)).filter(({ type }) => type === KeptTextWatch).length;

  it("is watched on every page of every root", async () => {
    const roots = [await workspaceDocument("ada"), EntryLayout({ children: null }), PublishedLayout({ children: null }), RenderLayout({ children: null })];
    expect(roots.map(watches)).toEqual([1, 1, 1, 1]);
  });

  it("is kept for the session the workspace was served to", async () => {
    who.asked = [];
    const { accountId, session } = all(await workspaceDocument("ada")).find(({ type }) => type === PrivateWorkspace)!.props as { accountId?: string; session?: string };
    expect([accountId, session]).toEqual(["ada", expect.stringMatching(/^[0-9a-f]{24}$/)]);
    // Each read of the request has a session of its own here.
    expect(who.asked.map((headers) => sessionName(new Request("http://instance.test", { headers }), db))).toContain(session);
  });

  it("goes on the two screens that nobody in a session gets, and stays on those somebody signed in may open", async () => {
    const service = vi.spyOn(external, "externalSignIn");
    const drawn = async (Page: () => ReactNode | Promise<ReactNode>) => renderToStaticMarkup(<>{await Page()}</>).includes(NO_TYPED_TEXT);
    const signIn = (go?: string) => () => SignInPage({ searchParams: Promise.resolve({ go }) });
    service.mockReturnValue({ enabled: false } as never);
    expect([await drawn(signIn()), await drawn(SetupPage), await drawn(AcceptPage)]).toEqual([true, true, false]);
    service.mockReturnValue({ enabled: true } as never);
    expect([await drawn(signIn()), await drawn(signIn("home")), await drawn(AcceptPage), await drawn(ArrivePage)]).toEqual([true, true, false, false]);
    expect(renderToStaticMarkup(EntryLayout({ children: null }))).not.toContain(NO_TYPED_TEXT);
  });
});

describe("the route tree", () => {
  const APP = "src/app";
  function* pages(dir: string): Generator<string> {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (statSync(full).isDirectory()) yield* pages(full);
      else if (/^page\.tsx?$/.test(entry)) yield full;
    }
  }
  const ROOTS = ["src/app/(workspace)", "src/app/(entry)", "src/app/v", "src/app/render"];

  it("has no top-level layout, and every page sits under exactly one of the four roots", () => {
    expect(existsSync(`${APP}/layout.tsx`)).toBe(false);
    const found = [...pages(APP)];
    expect(found.length).toBeGreaterThan(10);
    for (const page of found) {
      const roots = ROOTS.filter(root => page.startsWith(`${root}/`) && existsSync(`${root}/layout.tsx`));
      expect(roots, page).toHaveLength(1);
    }
  });

  it("keeps the render view where the export drift check reads it", () => {
    expect(existsSync("src/app/render/[id]/RenderExportView.tsx")).toBe(true);
    expect(existsSync("src/app/render/[id]/page.tsx")).toBe(true);
  });

  it("catches an unknown address under the published and the render root inside that root, never the workspace's not-found", () => {
    // Without these, `/v`, `/v/<token>/extra`, `/render` and `/render/<id>/extra`
    // match no page of their own root and fall to the framework's not-found.
    const scoped: [string, () => never, string][] = [
      ["src/app/v/page.tsx", PublishedRootPage, "src/app/v/not-found.tsx"],
      ["src/app/v/[token]/[...missing]/page.tsx", PublishedMissingPage, "src/app/v/not-found.tsx"],
      ["src/app/render/page.tsx", RenderRootPage, "src/app/render/not-found.tsx"],
      ["src/app/render/[id]/[...missing]/page.tsx", RenderMissingPage, "src/app/render/not-found.tsx"],
    ];
    for (const [page, Page, notFoundPage] of scoped) {
      expect(existsSync(page), page).toBe(true);
      expect(existsSync(notFoundPage), notFoundPage).toBe(true);
      let thrown: unknown;
      try { Page(); } catch (error) { thrown = error; }
      expect((thrown as { digest?: string }).digest, page).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    }
    expect(renderToStaticMarkup(<RenderNotFound />)).toBe("<h1>Page not found</h1>");
  });

  it("hands any other unknown address to the framework's not-found, drawn as the workspace's not-found page", async () => {
    // A catch-all page inside the workspace answers 200: the workspace holds
    // its pages out of the server render until the session is confirmed, so
    // the page's not-found never sets the status. The framework's own
    // not-found sets 404 before rendering; it is switched on in the config.
    const workspace = path.join(APP, "(workspace)");
    const catchAlls = readdirSync(workspace).filter(entry => /^\[\[?\.\.\./.test(entry));
    expect(catchAlls).toEqual([]);
    expect(readFileSync("next.config.ts", "utf8")).toMatch(/experimental:\s*\{[^}]*\bglobalNotFound:\s*true\b/);
    const page = await GlobalNotFound();
    expect(page.type).toBe(WorkspaceLayout);
    expect((page.props as { children: ReactElement }).children.type).toBe(WorkspaceNotFound);
    // Drawn whole for the signed-in person: the document with their look.
    preferences.mergeAccountLook("ada", { color: "harbor" }, db);
    who.account = "ada";
    const document = (await WorkspaceLayout(page.props as { children: ReactNode })) as Document;
    expect(htmlTag(document)).toContain('data-look-color="harbor"');
    const markup = renderToStaticMarkup(<WorkspaceNotFound />);
    expect(markup).toContain("<h1>Page not found</h1>");
    expect(markup).toContain('href="/"');
  });

  it("draws the item's own words when the gate names the kind, and the generic page for anything else", async () => {
    const body = async (absent: string | null) => {
      who.absent = absent;
      try {
        const page = await GlobalNotFound();
        return renderToStaticMarkup((page.props as { children: ReactElement }).children);
      } finally {
        who.absent = null;
      }
    };
    for (const [kind, title, href] of [["map", "Map not found", "/maps"], ["workflow", "Workflow not found", "/workflows"],
      ["dataset", "Table not found", "/data"], ["project", "Project not found", "/projects"],
      ["template", "Template not found", "/templates"]]) {
      const markup = await body(kind);
      expect(markup, kind).toContain(`<h1>${title}</h1>`);
      expect(markup, kind).toContain(`href="${href}"`);
    }
    expect(await body("nonsense")).toContain("<h1>Page not found</h1>");
    expect(await body(null)).toContain("<h1>Page not found</h1>");
  });
});
