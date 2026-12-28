import { act, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MapsScreen } from "./MapsScreen";
import type { ProjectScope } from "./scope/model";
import { SignedIn } from "./sharing/signed-in";
import { mountForm } from "./testing/field-host";
import { BUILT_IN_PICTURE_BASEMAPS } from "@/lib/test-support/basemaps";

/**
 * The list pages with nothing to show, each page with its own reads, over a
 * server the test answers for: what stands in the list's place, whether the
 * heading's button is there, and what the block's button does.
 */

const at = vi.hoisted(() => ({ scope: { kind: "all" } as unknown }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/" }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light" }) }));
vi.mock("./use-view-prefs", async (original) => ({
  ...(await original<typeof import("./use-view-prefs")>()),
  useViewPrefs: () => ({ view: "grid", sort: "name", settled: true, setView: vi.fn(), setSort: vi.fn() }),
}));
// The address, as state: a pick reads the list again.
vi.mock("./scope/use-scope", async () => {
  const { useState } = await import("react");
  return {
    useProjectScope: () => {
      const [scope, setScope] = useState(at.scope);
      return { scope, setScope };
    },
  };
});
vi.mock("./MapStrip", () => ({ MapStrip: () => null }));

const ada = { name: "Ada Okafor", sqlName: "ada" };
const stamp = { createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-02T00:00:00Z", editRevision: "r1" };
const owned = { owner: ada, home: ada.sqlName, projectId: null, ...stamp };
const project = (id: string, name: string, role = "owner") => ({ id, name, note: null, role, owner: ada, ...stamp });

/** Each page: its screen, where its list is read, one item of it, and its words. */
const PAGES = {
  Maps: {
    screen: () => <MapsScreen pictureBasemaps={BUILT_IN_PICTURE_BASEMAPS} />,
    list: "/api/maps",
    picked: (id: string) => `/api/maps?project=${id}`,
    body: (items: unknown[]): unknown => items,
    item: (name: string) => ({
      id: name, name, viewport: { lng: 0, lat: 0, zoom: 2 }, basemap: null, customBasemap: null, basemapLayers: null, note: null,
      legendCorner: null, legendOrder: null, timeline: null, widgets: [], widgetsPublished: false, publishToken: null, publishedAt: null,
      published: false, layerCount: 1, layerColors: [], ...owned,
    }),
    add: "New map",
    /** What pressing the block's button leads to. */
    adds: () => expect(posted).toEqual(["/api/maps"]),
    empty: "No maps yet",
    failed: "Your maps didn't load",
    none: "No maps match",
    all: "Show all maps",
    inside: "No maps in Port traffic yet",
  },
};
type Page = (typeof PAGES)[keyof typeof PAGES];

let form: ReturnType<typeof mountForm>;
/** What the server says to each address; an address without an answer is held. */
let says: Record<string, () => Response>;
let posted: string[];
let asked: string[];
beforeEach(() => {
  at.scope = { kind: "all" };
  says = {};
  posted = [];
  asked = [];
  vi.stubGlobal("fetch", vi.fn((input: string, init?: RequestInit) => {
    const url = String(input);
    if (init?.method && init.method !== "GET") {
      posted.push(url);
      return new Promise<Response>(() => {});
    }
    asked.push(url);
    return says[url] ? Promise.resolve(says[url]()) : new Promise<Response>(() => {});
  }));
  form = mountForm();
});
afterEach(() => {
  form.unmount();
  vi.unstubAllGlobals();
});

const json = (body: unknown, status = 200) => () => Response.json(body, { status });
const refusal = (status: number, code: string, message: string) => json({ error: { code, message } }, status);
const answers = (page: Page, items: unknown[]) => {
  says[page.list] = json(page.body(items));
  says["/api/projects"] = json([project("p", "Port traffic"), project("v", "Vistas", "viewer")]);
};
const open = async (page: Page, scope: ProjectScope = { kind: "all" }) => {
  at.scope = scope;
  await form.render(<SignedIn name="Ada Okafor" sqlName="ada">{page.screen()}</SignedIn>);
  await form.settle();
};
const shows = () => form.one("[data-list-shows]").getAttribute("data-list-shows");
const heading = () => form.one("[data-list-shows]").querySelector("h2")?.textContent ?? null;
const away = () => form.one("[data-list-heading]").querySelector("[data-away]") !== null;
/** The buttons in the list's place. */
const buttons = () => form.one("[data-list-shows]").querySelectorAll("button").map((b) => b.textContent);
const press = (text: string) => act(async () => {
  const b = form.one("[data-list-shows]").querySelectorAll("button").find((x) => x.textContent === text);
  if (!b) throw new Error(`no button in the block says ${text}`);
  b.focus();
  b.click();
});
const focused = () => form.document.activeElement?.tagName.toLowerCase();

describe.each(Object.entries(PAGES))("%s", (title, page) => {
  it("has nothing of its own in the list's place while it loads, and keeps its heading's button", async () => {
    await open(page);
    expect([shows(), buttons(), away()]).toEqual(["loading", [], false]);
  });

  it("holds the one button when it is empty, and the heading holds none", async () => {
    answers(page, []);
    await open(page);
    expect([shows(), heading(), buttons(), away()]).toEqual(["empty", page.empty, [page.add], true]);
    await press(page.add);
    page.adds();
  });

  it("is empty, and not without a match, whatever is typed", async () => {
    answers(page, []);
    await open(page);
    await form.type(form.one(`input[aria-label="Search ${title.toLowerCase()}"]`), "hexbin");
    expect(heading()).toBe(page.empty);
  });

  it("says that it did not load, and reads the list again with the focus on the title", async () => {
    answers(page, [page.item("Quays")]);
    says[page.list] = refusal(503, "at_capacity", "Too many at once.");
    await open(page);
    expect([shows(), heading(), away()]).toEqual(["failed", page.failed, false]);
    expect(form.one("[data-list-shows]").textContent).toContain("The server is busy. Try again in a moment.");
    expect(buttons()[0]).toBe("Try again");
    answers(page, [page.item("Quays")]);
    await press("Try again");
    await form.settle();
    expect([shows(), focused()]).toEqual(["list", "h1"]);
  });

  it("says that nothing matches, and Clear search brings the list back with the focus in the search", async () => {
    answers(page, [page.item("Quays"), page.item("Roads")]);
    await open(page);
    expect([shows(), away()]).toEqual(["list", false]);
    const search = form.one(`input[aria-label="Search ${title.toLowerCase()}"]`);
    await form.type(search, "hexbin");
    expect([shows(), heading(), buttons(), away()]).toEqual(["none", `${page.none} “hexbin”`, ["Clear search"], false]);
    expect(form.all("[data-list-count]").map((c) => c.textContent)).toEqual(["0 of 2 shown"]);
    await press("Clear search");
    expect([shows(), focused()]).toEqual(["list", "input"]);
  });
});

const scoped = Object.entries(PAGES).filter(([, page]) => "picked" in page);
describe.each(scoped)("%s behind the project filter", (_, page) => {
  const face = () => form.one('button[aria-label="Filter by project"]').textContent;

  it("offers a new one in a project one can add to, and none in one that one can only view", async () => {
    answers(page, [page.item("Quays")]);
    says[page.picked("p")] = says[page.picked("v")] = json(page.body([]));
    await open(page, { kind: "project", id: "p" });
    expect([heading(), buttons(), away()]).toEqual([page.inside, [page.add], true]);
    form.unmount();
    form = mountForm();
    await open(page, { kind: "project", id: "v" });
    expect([heading(), buttons(), away()]).toEqual([page.inside.replace("Port traffic", "Vistas"), [], true]);
  });

  it("keeps the project's name on the filter when its list failed", async () => {
    answers(page, [page.item("Quays")]);
    says[page.picked("p")] = refusal(500, "internal", "No.");
    await open(page, { kind: "project", id: "p" });
    expect([shows(), face()]).toEqual(["failed", "Port traffic· 0"]);
  });

  it("says that a project is gone, and Show all opens the whole list with the focus on the title", async () => {
    answers(page, [page.item("Quays")]);
    says[page.picked("gone")] = refusal(404, "not_found", "No project with id gone.");
    await open(page, { kind: "project", id: "gone" });
    expect([shows(), heading(), buttons(), face()]).toEqual(["empty", "This project can't be opened", [page.all], "This project"]);
    await press(page.all);
    await form.settle();
    expect([shows(), focused(), face()]).toEqual(["list", "h1", "All projects"]);
  });
});
