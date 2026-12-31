import { act, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectionsLedger } from "./connections/ConnectionsLedger";
import { MapsScreen } from "./MapsScreen";
import { TablesScreen } from "./TablesScreen";
import { WorkflowsScreen } from "./WorkflowsScreen";
import { ProjectsScreen } from "./ProjectsScreen";
import { TemplatesScreen } from "./templates/TemplatesScreen";
import { forgetTemplatesForTests } from "./templates/list-memory";
import { UsersScreen } from "./users/UsersScreen";
import type { ProjectScope } from "./scope/model";
import { SignedIn } from "./sharing/signed-in";
import { mountForm } from "./testing/field-host";
import { BUILT_IN_PICTURE_BASEMAPS } from "@/lib/test-support/basemaps";

/**
 * The list pages with nothing to show, each page with its own reads, over a
 * server the test answers for: what stands in the list's place, whether the
 * heading's button is there, and what the block's button does.
 */

const at = vi.hoisted(() => ({ scope: { kind: "all" } as unknown, went: [] as string[], pick: null as unknown as (scope: unknown) => void }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: (to: string) => at.went.push(to), replace: vi.fn() }), usePathname: () => "/" }));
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
      at.pick = setScope;
      return { scope, setScope };
    },
  };
});
vi.mock("./MapStrip", () => ({ MapStrip: () => null }));
vi.mock("./use-grid-columns", () => ({ useGridColumns: () => null }));

const ada = { name: "Ada Okafor", sqlName: "ada" };
const stamp = { createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-02T00:00:00Z", editRevision: "r1" };
const owned = { owner: ada, home: ada.sqlName, projectId: null, ...stamp };
const project = (id: string, name: string, role = "owner") => ({ id, name, note: null, role, owner: ada, ...stamp });

/** Each page: its screen, where its list is read, one item of it, and its words. */
const PAGES = {
  Maps: {
    screen: () => <MapsScreen pictureBasemaps={BUILT_IN_PICTURE_BASEMAPS} />,
    kind: "map",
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
    reached: "No maps in a project you’re not in",
    /** A chip that leaves some of the list, or none of it. */
    chip: "Published",
  },
  Data: {
    screen: () => <TablesScreen />,
    kind: "dataset",
    list: "/api/tables",
    picked: (id: string) => `/api/tables?project=${id}`,
    body: (items: unknown[]): unknown => items,
    item: (name: string) => ({
      id: `t-${name}`, name, qualifiedName: name, geometryColumn: "geom", geometryType: "POINT", rowCount: 10, sizeBytes: 100,
      projectIds: [], source: "upload", importedAt: null, ...owned,
    }),
    add: "Add data",
    adds: () => expect(form.one('[role="dialog"]').getAttribute("aria-label")).toBe("Add data"),
    empty: "No data yet",
    failed: "Your data didn't load",
    none: "No data matches",
    all: "Show all data",
    inside: "No data in Port traffic yet",
    reached: "No data in a project you’re not in",
    chip: "Upload · 2",
  },
  Workflows: {
    screen: () => <WorkflowsScreen />,
    kind: "workflow",
    list: "/api/recipes?origin=workflow",
    picked: (id: string) => `/api/recipes?origin=workflow&project=${id}`,
    body: (items: unknown[]): unknown => ({ recipes: items }),
    item: (name: string) => ({
      id: name, name, origin: "workflow", steps: [], summary: { status: "never_run", count: 0, nodes: 1, sources: 0, liveOutputs: 0 }, ...owned,
    }),
    add: "New workflow",
    adds: () => expect(form.one('[role="dialog"]').getAttribute("aria-label")).toBe("New workflow"),
    empty: "No workflows yet",
    failed: "Your workflows didn't load",
    none: "No workflows match",
    all: "Show all workflows",
    inside: "No workflows in Port traffic yet",
    reached: "No workflows in a project you’re not in",
    chip: "Needs attention",
  },
  Projects: {
    screen: () => <ProjectsScreen />,
    list: "/api/projects",
    body: (items: unknown[]): unknown => items,
    item: (name: string) => ({
      ...project(name, name), mapCount: 0, publishedMapCount: 0, recipeCount: 0, tableCount: 0, sizeBytes: 0, sizeComplete: true,
    }),
    add: "New project",
    adds: () => expect(form.one('[role="dialog"]').getAttribute("aria-label")).toBe("New project"),
    empty: "No projects yet",
    failed: "Your projects didn't load",
    none: "No projects match",
  },
  Connections: {
    screen: () => <ConnectionsLedger refusal={null} />,
    list: "/api/connections/postgis",
    body: (items: unknown[]): unknown => items,
    item: (name: string) => ({
      id: name, name, host: "db.example.test", port: 5432, database: "gis", username: "reader", ssl: true, sslVerify: false,
      status: "connected", lastCheckedAt: "2026-10-01T00:00:00.000Z", lastCheckError: null, serverVersion: null, postgisVersion: null, ...stamp,
    }),
    add: "Add connection",
    adds: () => expect(at.went).toEqual(["/connections/new"]),
    empty: "No connections yet",
    failed: "Your connections didn't load",
    none: "No connections match",
  },
  Users: {
    screen: () => <UsersScreen />,
    list: "/api/users",
    body: (items: unknown[]): unknown => ({ users: items, deletions: [] }),
    item: (name: string) => ({
      id: name, name, email: "a@example.test", sqlName: "a", isAdmin: false, status: "active", isOriginal: false, lastSignInAt: null, ...stamp,
    }),
    failed: "The users didn't load",
    none: "No users match",
  },
  Templates: {
    screen: () => <TemplatesScreen />,
    list: "/api/templates",
    body: (items: unknown[]): unknown => ({
      templates: items,
      catalogue: { state: "listed", host: null, folder: true, readAt: null, reason: null, status: null },
      downloads: { versions: 0, bytes: 0 },
    }),
    item: (name: string) => ({
      id: name, kind: "map", version: 1, title: name, question: "Where?", place: "Hamburg", tags: ["Time"], dataDate: "2025",
      sources: [], steps: null, origin: "shipped", installed: 1, listed: null, present: true, size: 1000, picture: "kept",
    }),
    failed: "The templates didn't load",
    none: "No templates match",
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
  at.went = [];
  forgetTemplatesForTests();
  says = {};
  posted = [];
  asked = [];
  vi.stubGlobal("fetch", vi.fn((input: string, init?: RequestInit) => {
    const url = String(input);
    if (init?.method && init.method !== "GET") {
      posted.push(url);
      const made = says[`${init.method} ${url}`];
      return made ? Promise.resolve(made()) : new Promise<Response>(() => {});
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
  // What a page reads beside its own list.
  says["/api/projects"] = json([project("p", "Port traffic"), project("v", "Vistas", "viewer")]);
  says["/api/maps"] = says["/api/tables"] = json([]);
  says["/api/recipes?origin=workflow"] = json({ recipes: [] });
  says["/api/account"] = json({ account: { id: "me", isAdmin: true } });
  says["/api/config"] = json({ externalSignIn: { enabled: false } });
  for (const item of items) says[`/api/connections/postgis/${(item as { id: string }).id}/snapshots`] = json({ snapshots: [] });
  says[page.list] = json(page.body(items));
};
const open = async (page: Page, scope: ProjectScope = { kind: "all" }) => {
  at.scope = scope;
  await form.render(<SignedIn account={ada}>{page.screen()}</SignedIn>);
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

const { Maps, Data, Workflows, Projects, Connections } = PAGES;
/** Whoever reads the users is one of them, and the app ships with templates. */
describe.each(Object.entries({ Maps, Data, Workflows, Projects, Connections }))("%s with nothing in it", (title, page) => {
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
});

describe.each(Object.entries(PAGES))("%s", (title, page) => {
  it("has nothing of its own in the list's place while it loads, and keeps its heading's button", async () => {
    await open(page);
    expect([shows(), buttons(), away()]).toEqual(["loading", [], false]);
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

  it("takes an answer without its list for one that did not load, never for an empty one", async () => {
    answers(page, [page.item("Quays")]);
    says[page.list] = json({ error: null });
    await open(page);
    expect([shows(), heading(), buttons()[0]]).toEqual(["failed", page.failed, "Try again"]);
  });

  it("says that nothing matches, and Clear search brings the list back with the focus in the search", async () => {
    answers(page, [page.item("Quays"), page.item("Roads")]);
    await open(page);
    expect([shows(), away()]).toEqual(["list", false]);
    const search = form.one(`input[aria-label="Search ${title.toLowerCase()}"]`);
    await form.type(search, "hexbin");
    expect([shows(), heading(), buttons(), away()]).toEqual(["none", `${page.none} “hexbin”`, ["Clear search"], false]);
    expect(form.all("[data-list-count]").map((c) => c.textContent)).toEqual("add" in page ? ["0 of 2 shown"] : []);
    await press("Clear search");
    expect([shows(), focused()]).toEqual(["list", "input"]);
  });
});

describe.each(Object.entries({ Maps, Data, Workflows }))("%s behind a chip", (title, page) => {
  const chip = (text: string) => form.one('[role="group"]').querySelectorAll("button").find((b) => b.textContent.startsWith(text))!;

  it("clears both when a search and a chip leave nothing", async () => {
    answers(page, [page.item("Quays"), page.item("Roads")]);
    await open(page);
    await form.press(chip(page.chip));
    await form.type(form.one(`input[aria-label="Search ${title.toLowerCase()}"]`), "hexbin");
    expect([heading(), buttons()]).toEqual([`${page.none} “hexbin”`, ["Clear search and filters"]]);
    await press("Clear search and filters");
    expect([shows(), chip("All").getAttribute("data-on"), focused()]).toEqual(["list", "true", "input"]);
  });
});

describe("Maps with a chip alone", () => {
  it("names the filter, and Clear filter brings the list back", async () => {
    answers(Maps, [Maps.item("Quays"), Maps.item("Roads")]);
    await open(Maps);
    await form.press(form.all("button").find((b) => b.textContent.startsWith("Published"))!);
    expect([heading(), buttons()]).toEqual(["No maps match this filter", ["Clear filter"]]);
    await press("Clear filter");
    expect([shows(), focused()]).toEqual(["list", "input"]);
  });
});

describe("Users", () => {
  const { Users } = PAGES;
  const row = () => form.all('input[aria-label="Email"]').length;

  it("keeps the card while an invitation is written, and says under it that nobody matches", async () => {
    answers(Users, [Users.item("Bo")]);
    await open(Users);
    await form.press(form.all("button").find((b) => b.textContent.trim() === "Invite")!);
    await form.type(form.one('input[aria-label="Search users"]'), "hexbin");
    expect([shows(), heading(), row()]).toEqual(["none", "No users match “hexbin”", 1]);
    await press("Clear search");
    expect([shows(), row()]).toEqual(["list", 1]);
  });

  it("keeps the list, with a note over it, when a change is refused", async () => {
    answers(Users, [Users.item("Bo")]);
    await open(Users);
    vi.stubGlobal("fetch", vi.fn(async () => refusal(500, "internal", "Not now.")()));
    await form.press(form.all('button[aria-expanded="false"]')[0]);
    await form.press(form.button("Make admin"));
    await form.settle();
    expect([shows(), form.main.textContent.includes("Not now."), form.all("[data-sign]").length]).toEqual(["list", true, 0]);
  });
});

describe("Projects", () => {
  it("puts the focus on the title when the first project, made from the block, takes its place", async () => {
    answers(Projects, []);
    await open(Projects);
    await press("New project");
    says["POST /api/projects"] = json(Projects.item("Quays"), 201);
    says["/api/projects"] = json([Projects.item("Quays")]);
    await form.type(form.one('[role="dialog"]').querySelector("input")!, "Quays");
    await form.press(form.button("Create"));
    await form.settle();
    expect([form.all('[role="dialog"]').length, shows(), focused()]).toEqual([0, "list", "h1"]);
  });

  it("says what is in no project only under the list", async () => {
    answers(Projects, [Projects.item("Quays")]);
    says["/api/maps"] = json([Maps.item("Berths")]);
    await open(Projects);
    const place = () => form.one("[data-list-shows]").textContent;
    expect(place()).toContain("Not in a project:");
    await form.type(form.one('input[aria-label="Search projects"]'), "hexbin");
    expect([shows(), place().includes("Not in a project:")]).toEqual(["none", false]);
  });
});

describe("Templates", () => {
  const { Templates } = PAGES;

  it("shows that it loads after Try again, and not the cards it remembers", async () => {
    answers(Templates, [Templates.item("Harbour")]);
    await open(Templates);
    expect(shows()).toBe("list");
    form.unmount();
    form = mountForm();
    says[Templates.list] = refusal(500, "internal", "No.");
    await open(Templates);
    expect(shows()).toBe("failed");
    delete says[Templates.list];
    await press("Try again");
    expect([shows(), form.all("[data-sign]").map((s) => s.getAttribute("data-sign")), form.main.textContent.includes("Harbour")]).toEqual(["loading", ["loading"], false]);
  });
});

describe("Data's folders", () => {
  it("hold a match of their own: a search that only finds an output shows its folder", async () => {
    answers(Data, [Data.item("Quays"), { ...Data.item("Berths by hour"), source: "operation", recipeId: "w", recipeOrigin: "workflow" }]);
    says["/api/recipes?origin=workflow"] = json({
      recipes: [{ id: "w", name: "Port model", origin: "workflow", summary: { status: "up_to_date", count: 0, nodes: 1, sources: 1, liveOutputs: 1 }, steps: [{ id: "s", output: { id: "t-Berths by hour" } }], ...owned }],
    });
    await open(Data);
    await form.type(form.one('input[aria-label="Search data"]'), "by hour");
    expect([shows(), form.one("[data-list-count]").textContent]).toEqual(["list", "1 of 2 shown"]);
    expect(form.one("[data-list-shows]").textContent).toContain("Port model");
  });
});

describe.each(Object.entries({ Maps, Data, Workflows }))("%s behind the project filter", (_, page) => {
  const filter = () => form.all("button").find((b) => b.getAttribute("aria-label")?.startsWith("Filter by project"))!;
  const search = () => form.all("input").find((i) => i.getAttribute("aria-label")?.startsWith("Search "))!;
  const face = () => filter().textContent;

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
    expect([shows(), face(), filter().getAttribute("aria-label")]).toEqual(["failed", "Port traffic· 0", "Filter by project: Port traffic"]);
  });

  it("shows the whole list with Show all, whatever was typed or picked before", async () => {
    answers(page, [page.item("Quays"), page.item("Roads")]);
    says[page.picked("gone")] = refusal(404, "not_found", "No project with id gone.");
    await open(page);
    const chips = () => form.one('[role="group"]').querySelectorAll("button");
    await form.press(chips().find((b) => b.textContent.startsWith(page.chip))!);
    await act(async () => at.pick({ kind: "project", id: "gone" }));
    await form.settle();
    expect(heading()).toBe("This project can't be opened");
    await form.type(search(), "hexbin");
    await press(page.all);
    await form.settle();
    expect([shows(), chips()[0].getAttribute("data-on"), form.props(search()).value, focused()]).toEqual(["list", "true", "", "h1"]);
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

  /** One's own item, still filed in a project one is no longer in. */
  const left = (name: string) => ({ ...(page.item(name) as object), ...(page.kind === "dataset" ? { projectIds: ["gone"] } : { projectId: "gone" }) });
  const line = () => form.one("[data-list-heading]").querySelector("p")!.textContent;
  const openUnreached = async () => {
    answers(page, [page.item("Quays"), left("Roads")]);
    says[page.picked("unreached")] = json(page.body([left("Roads")]));
    await open(page, { kind: "unreached" });
  };

  it("shows what is in a project one is not in, and says so on the filter and under the title", async () => {
    await openUnreached();
    expect([shows(), face(), line()]).toEqual(["list", "In a project you’re not in· 1", "1 in a project you’re not in"]);
    const place = form.one("[data-list-shows]").textContent;
    expect([place.includes("Roads"), place.includes("Quays")]).toEqual([true, false]);
  });

  it("offers the whole list when the last one leaves it", async () => {
    await openUnreached();
    const { id } = page.item("Roads") as { id: string };
    says[`/api/maps/${id}/dependencies`] = says[`/api/recipes/${id}/dependencies`] = json({ datasets: [] });
    says[`/api/projects/gone/members/removal?${new URLSearchParams({ kind: page.kind, item: id })}`] = json({
      item: { kind: page.kind, id, name: "Roads", owner: null }, project: { id: "gone", name: null }, readers: [], complete: true, canPutBack: false,
    });
    says["PATCH /api/projects/gone/members"] = json({ undo: [] });
    // The read that follows is held: the list lets go on its own.
    await form.press(form.all("button").find((b) => /to a(nother)? project: Roads$/.test(b.getAttribute("aria-label") ?? ""))!);
    await form.settle();
    for (const url of [page.list, page.picked("unreached")]) delete says[url];
    // The filing window gives way to the question, whose button does it.
    await form.press(form.button("Take it out"));
    await form.settle();
    await form.press(form.button("Take it out"));
    await form.settle();
    expect([shows(), heading(), buttons(), away()]).toEqual(["empty", page.reached, [page.all], true]);
    expect(face()).toBe("In a project you’re not in· 0");
    says[page.list] = json(page.body([page.item("Quays"), page.item("Roads")]));
    await press(page.all);
    await form.settle();
    expect([shows(), face(), focused()]).toEqual(["list", "All projects", "h1"]);
  });
});

describe("a new map while the maps in a project one is not in are picked", () => {
  it("is made in no project", async () => {
    answers(Maps, [{ ...Maps.item("Roads"), projectId: "gone" }]);
    says[Maps.picked("unreached")] = json([{ ...Maps.item("Roads"), projectId: "gone" }]);
    await open(Maps, { kind: "unreached" });
    await form.press(form.one("[data-list-heading]").querySelector("button")!);
    const [, init] = vi.mocked(fetch).mock.calls.find(([, i]) => i?.method === "POST")!;
    expect(JSON.parse(String(init!.body))).not.toHaveProperty("projectId");
  });
});
