// The seven list pages with their reads answered by the test: a list can be
// held, refused, dropped, empty or full without a row on the server, so every
// state stands for as long as it is measured.
import type { BrowserContext, Page, Route } from "@playwright/test";
import { routeHouse } from "./support";

const ada = { name: "Ada Okafor", sqlName: "ada" };
const stamp = { createdAt: "2026-09-01T08:00:00Z", updatedAt: "2026-09-02T08:00:00Z", lastChangedAt: "2026-09-02T08:00:00Z", editRevision: "r1" };
const owned = { owner: ada, home: ada.sqlName, projectId: null, ...stamp };

export interface ListPage {
  title: string;
  path: string;
  /** Where the page reads its list. */
  list: string;
  /** The list's answer around these items. */
  body: (items: unknown[]) => unknown;
  item: (name: string) => unknown;
  search: string;
  /** The heading's button, on the pages that have one. */
  action?: { name: string; role: "button" | "link" };
  /** The pages with Sort and a place for the count. */
  sort?: string;
  /** The pages with the project filter. */
  scoped?: true;
}

const map = (name: string) => ({
  id: name, name, viewport: { lng: 0, lat: 0, zoom: 2 }, basemap: null, customBasemap: null, basemapLayers: null, note: null,
  legendCorner: null, legendOrder: null, timeline: null, widgets: [], widgetsPublished: false, publishToken: null, publishedAt: null,
  published: false, layerCount: 1, layerColors: ["#12939A"], ...owned,
});
const table = (name: string) => ({
  id: `t-${name}`, name, qualifiedName: name, geometryColumn: "geom", geometryType: "POINT", rowCount: 10, sizeBytes: 1000,
  projectIds: [], source: "upload", importedAt: null, crsAssumed: false, ...owned,
});
const workflow = (name: string) => ({
  id: name, name, origin: "workflow", steps: [], summary: { status: "never_run", count: 0, nodes: 1, sources: 0, liveOutputs: 0 }, ...owned,
});
const project = (name: string, role = "owner") => ({
  id: name, name, note: null, role, owner: ada, ...stamp,
  mapCount: 0, publishedMapCount: 0, recipeCount: 0, tableCount: 0, sizeBytes: 0, sizeComplete: true,
});
const connection = (name: string) => ({
  id: name, name, host: "db.example.test", port: 5432, database: "gis", username: "reader", ssl: true, sslVerify: false, ...stamp,
  status: "connected", lastCheckedAt: "2026-09-02T08:00:00Z", lastCheckError: null, serverVersion: "PostgreSQL 16.4", postgisVersion: "3.4.3",
});
const user = (name: string) => ({
  id: name, name, email: `${name.toLowerCase().replace(/\W/g, "")}@example.test`, sqlName: "someone", isAdmin: false, status: "active",
  isOriginal: false, lastSignInAt: null, ...stamp,
});
const template = (name: string) => ({
  id: name, kind: "map", version: 1, title: name, question: "Where is the water deep enough?", place: "Hamburg", tags: ["Time"], dataDate: "2025",
  sources: [{ name: "Soundings", licence: "CC-BY-4.0", credit: "Port Authority" }], steps: null, origin: "shipped", installed: 1,
  listed: null, present: true, size: 1000, picture: null,
});
const plain = (items: unknown[]) => items;

export const LISTS: Record<"maps" | "data" | "workflows" | "projects" | "connections" | "users" | "templates", ListPage> = {
  maps: { title: "Maps", path: "/maps", list: "/api/maps", body: plain, item: map, search: "Search maps", action: { name: "New map", role: "button" }, sort: "Sort maps", scoped: true },
  data: { title: "Data", path: "/data", list: "/api/tables", body: plain, item: table, search: "Search data", action: { name: "Add data", role: "button" }, sort: "Sort tables", scoped: true },
  workflows: { title: "Workflows", path: "/workflows", list: "/api/recipes?origin=workflow", body: (items) => ({ recipes: items }), item: workflow, search: "Search workflows", action: { name: "New workflow", role: "button" }, sort: "Sort workflows", scoped: true },
  projects: { title: "Projects", path: "/projects", list: "/api/projects", body: plain, item: project, search: "Search projects", action: { name: "New project", role: "button" }, sort: "Sort projects" },
  connections: { title: "Connections", path: "/connections", list: "/api/connections/postgis", body: plain, item: connection, search: "Search connections", action: { name: "Add connection", role: "link" }, sort: "Sort connections" },
  users: { title: "Users", path: "/users", list: "/api/users", body: (items) => ({ users: items, deletions: [] }), item: user, search: "Search users", action: { name: "Invite", role: "button" } },
  templates: {
    title: "Templates", path: "/templates", list: "/api/templates", item: template, search: "Search templates",
    body: (items) => ({ templates: items, catalogue: { state: "listed", host: null, folder: true, readAt: null, reason: null, status: null }, downloads: { versions: 0, bytes: 0 } }),
  },
};

/** The address of a page's list in one project. */
export const inProject = (page: ListPage, id: string) => `${page.list}${page.list.includes("?") ? "&" : "?"}project=${encodeURIComponent(id)}`;

/** The projects the filter knows: one's own, and one that one can only view. */
export const OWN = "Berlin Mobility Lab";
export const VIEWED = "Port traffic";

type Say = "hold" | "drop" | { items: unknown[] } | { status: number; code?: string; words?: string; html?: string } | { json: unknown };

/** Stand between the pages and the server for every read a list page makes.
 * What is not said is answered as an instance with two projects and nothing
 * else in it. */
export async function answerLists(context: BrowserContext) {
  const said = new Map<string, Say>();
  const held: { address: string; route: Route }[] = [];
  /** The view the account saved, for the pages that have two. */
  let view: "grid" | "list" = "grid";
  const page = (address: string) => Object.values(LISTS).find((p) => p.list === address.replace(/[?&]project=[^&]*/, ""));
  const fulfil = async (route: Route, address: string, say: Exclude<Say, "hold">) => {
    if (say === "drop") return route.abort();
    if ("html" in say && say.html !== undefined) return route.fulfill({ status: say.status, contentType: "text/html", body: say.html });
    if ("status" in say) return route.fulfill({ status: say.status, json: { error: { code: say.code ?? "internal", message: say.words ?? "" } } });
    return route.fulfill({ json: "json" in say ? say.json : (page(address)?.body(say.items) ?? say.items) });
  };
  await routeHouse(context, {
    handler: async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const address = url.pathname + url.search;
      if (request.method() === "POST" && url.pathname === "/api/templates/refresh") {
        // The catalogue read again says what the list said.
        const last = said.get(LISTS.templates.list) ?? { items: [] };
        if (last !== "hold") await fulfil(route, LISTS.templates.list, last);
        return true;
      }
      if (request.method() !== "GET") return false;
      if (url.pathname === "/api/settings") {
        const prefs = Object.fromEntries(["maps", "data", "workflows", "projects"].map((name) => [name, { view, sort: "name" }]));
        await route.fulfill({ json: { viewPrefs: prefs } });
        return true;
      }
      if (/^\/api\/connections\/postgis\/[^/]+\/snapshots$/.test(url.pathname)) {
        await route.fulfill({ json: { snapshots: [] } });
        return true;
      }
      const say = said.get(address) ?? (address === "/api/projects" ? { items: [project(OWN), project(VIEWED, "viewer")] } : page(address) ? { items: [] } : null);
      if (say === null) return false;
      if (say === "hold") held.push({ address, route });
      else await fulfil(route, address, say);
      return true;
    },
  });
  return {
    /** What this address answers from now on. */
    say: (address: string, say: Say) => void said.set(address, say),
    /** Answer what this address is held for, and hold it no more. */
    release: async (address: string, say: Exclude<Say, "hold">) => {
      said.set(address, say);
      const mine = held.filter((one) => one.address === address);
      for (const one of mine) held.splice(held.indexOf(one), 1);
      for (const { route } of mine) await fulfil(route, address, say).catch(() => undefined);
    },
    /** Nothing said, nothing held: the next page starts anew. */
    reset: () => { said.clear(); held.length = 0; },
    view: (next: typeof view) => { view = next; },
  };
}

/** How many pixels a list page scrolls sideways, itself or a part of it. The
 * rows of a list are left out: too wide, they scroll inside their own frame. */
export const sideways = (page: Page) =>
  page.evaluate(() => {
    const parts = [...document.querySelectorAll("main, main *")].filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowX) && !el.matches("[class*=listCard], [class*=tableScroll]"));
    return Math.max(document.documentElement.scrollWidth - innerWidth, ...parts.map((el) => el.scrollWidth - el.clientWidth));
  });
