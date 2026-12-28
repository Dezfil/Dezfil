// Every place a person types or picks from a dropdown, and how to open it:
// one project with a map, a workflow and two datasets, a stubbed database
// connection and stubbed import services, so nothing leaves this machine.
// `form-fields.spec.ts` reads the fields on each.
import { expect, type Locator, type Page, type Route } from "@playwright/test";
import { readThenWriteBrowserSetup, readThenWriteFilingBrowserSetup } from "./edit-basis";
import { addLayer, createMap, patchMap, routeHouse, seedCsv, listAnswered } from "./support";

export const runId = Date.now().toString(36);
export type World = { project: string; projectName: string; map: string; layer: string; recipe: string; step: string; table: string; plain: string };

const post = <T,>(page: Page, path: string, body: unknown): Promise<T> =>
  page.evaluate(async ({ path, body }) => {
    const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
    return (await r.json()) as unknown;
  }, { path, body }) as Promise<T>;

export const CONNECTION = {
  id: "c-berlin", name: "Berlin traffic database", host: "db.berlin-mobility.example", port: 5432, database: "traffic", username: "reader",
  ssl: true, sslVerify: false, createdAt: "2026-08-01T08:00:00.000Z", status: "connected", lastCheckedAt: "2026-08-31T08:00:00.000Z", lastCheckError: null,
  serverVersion: "PostgreSQL 16.4", postgisVersion: "3.4.2",
};

/** Answers for what would otherwise reach a database or an outside
 * service; false lets the request through to the app. */
export async function answerOutside(route: Route): Promise<boolean> {
  const { pathname } = new URL(route.request().url());
  const method = route.request().method();
  const json = async (body: unknown, status = 200) => {
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    return true;
  };
  if (pathname === "/api/connections/postgis" && method === "GET") return json([CONNECTION]);
  if (pathname === `/api/connections/postgis/${CONNECTION.id}/snapshots`) return json({ snapshots: [] });
  if (pathname === `/api/connections/postgis/${CONNECTION.id}/tables`)
    return json({ tables: [{ schema: "public", table: "roads", kind: "table", system: false, geometryColumn: "geom", geometryType: "MULTILINESTRING", srid: 4326, spatialKind: "geometry", approxRows: 12450 }] });
  if (pathname === `/api/connections/postgis/${CONNECTION.id}/preview`)
    return json({ columns: [{ name: "id", type: "INTEGER", spatialKind: null }, { name: "geom", type: "GEOMETRY", spatialKind: "geometry" }], rows: [{ id: 1, geom: "LINESTRING (13 52, 14 53)" }] });
  if (pathname === `/api/connections/postgis/${CONNECTION.id}` && method === "GET") return json(CONNECTION);
  if (pathname === "/api/imports/overture/releases") return json({ releases: ["2026-11-19.0", "2026-10-22.0"], latest: "2026-11-19.0" });
  if (pathname === "/api/imports/overture/divisions/countries") return json({ countries: [{ code: "DE", name: "Germany", bbox: [5.9, 47.3, 15, 55.1] }, { code: "BA", name: "Bosnia and Herzegovina" }] });
  if (pathname === "/api/imports/overture/divisions/states") return json({ states: [{ code: "DE-BE", name: "Berlin" }, { code: "DE-MV", name: "Mecklenburg-Western Pomerania" }] });
  if (pathname === "/api/imports/overture/divisions/levels") return json({ levels: [{ subtype: "region", label: "State", count: 16, samples: ["Berlin", "Hesse"] }, { subtype: "county", label: "County", count: 401, samples: ["Harz"] }] });
  if (pathname === "/api/imports/overture/count")
    return json({ count: 16, query: "SELECT 16", levels: [{ subtype: "region", label: "State", count: 16, samples: ["Berlin", "Hesse"] }, { subtype: "county", label: "County", count: 401, samples: ["Harz"] }] });
  return false;
}

export async function seedWorld(page: Page): Promise<World> {
  await page.goto("/maps");
  const table = `ff_places_${runId}`, plain = `ff_visits_${runId}`;
  const rows = Array.from({ length: 24 }, (_, i) => `Stop ${i},${["tram", "bus", "rail"][i % 3]},${(i * 7) % 90},${(13.3 + i * 0.01).toFixed(3)},${(52.45 + (i % 6) * 0.02).toFixed(3)}`);
  await seedCsv(page, table, ["name,kind,riders,lng,lat", ...rows].join("\n"));
  await seedCsv(page, plain, ["stop,visits_per_weekday_in_the_year", "Stop 1,20", "Stop 2,31"].join("\n"));
  const projectName = `Berlin Mobility Lab ${runId}`;
  const project = (await post<{ id: string }>(page, "/api/projects", { name: projectName })).id;
  const map = await createMap(page, `Fields ${runId}`);
  const layer = await addLayer(page, map, "Stops", `SELECT * FROM ${table}`);
  await patchMap(page, map, {
    widgets: [{ id: "w-one", type: "category", layerId: layer, title: "Kinds", field: "kind", agg: "sum", aggField: "riders", unit: null, note: null, format: null, visible: true }],
  });
  const recipe = (await post<{ recipe: { id: string } }>(page, "/api/recipes", { name: `Fields flow ${runId}` })).recipe.id;
  const written = (await readThenWriteBrowserSetup(page, `/api/recipes/${recipe}`, () => ({
    method: "POST", path: `/api/recipes/${recipe}/steps`, body: { operation: "buffer", parameters: { input: table, distance: 500, name: `ff_near_${runId}` } },
  }))).json as { step: { id: string } };
  const step = written.step.id;
  await readThenWriteBrowserSetup(page, `/api/recipes/${recipe}`, () => ({
    method: "POST", path: `/api/recipes/${recipe}/steps`,
    body: { operation: "spatial_join", parameters: { left: table, right: table, predicate: "intersects", carry: [{ aggregate: "sum", field: "riders", as: "riders_here" }], name: `ff_joined_${runId}` } },
  }));
  const tables = await page.evaluate(async () => (await (await fetch("/api/tables")).json()) as { id: string; name: string }[]);
  const members = { addMaps: [map], addRecipes: [recipe], addTables: [tables.find((t) => t.name === table)!.id] };
  await readThenWriteFilingBrowserSetup(page, members, (expectedRevisions) => ({ method: "PATCH", path: `/api/projects/${project}/members`, body: { ...members, expectedRevisions } }));
  return { project, projectName, map, layer, recipe, step, table, plain };
}

export const house = (page: Page) => routeHouse(page.context(), { basemapStyleStub: true, handler: answerOutside });

const addData = async (page: Page, source: RegExp): Promise<Locator> => {
  await page.goto("/data");
  await listAnswered(page);
  await page.getByRole("button", { name: "Add data", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add data" });
  await dialog.getByRole("button", { name: source }).click();
  return dialog;
};
const builder = async (page: Page, w: World, tab?: string) => {
  await page.goto(`/maps/${w.map}`);
  await expect(page.locator("[data-layer-select]").first()).toBeVisible();
  if (tab) await page.getByRole("tablist", { name: "Builder panels" }).getByRole("tab", { name: tab }).click();
};
const layerPanel = async (page: Page, w: World) => {
  await builder(page, w);
  await page.locator("[data-layer-select]").first().click();
};

const openStep = async (page: Page, w: World, name: string) => {
  await page.goto(`/workflows/${w.recipe}`);
  await page.locator(`[data-node][data-name="${name}"]`).locator("[data-v]").first().click();
  await expect(page.locator("[data-node-panel]")).toBeVisible();
};

/** How each place is opened. The page is left with its fields on screen. */
export const PLACES: Record<string, (page: Page, w: World) => Promise<void>> = {
  "maps list": async (page) => void (await page.goto("/maps")),
  "data list": async (page) => void (await page.goto("/data")),
  "workflows list": async (page) => void (await page.goto("/workflows")),
  "projects list": async (page) => void (await page.goto("/projects")),
  "connections list": async (page) => void (await page.goto("/connections")),
  "users list": async (page) => void (await page.goto("/users")),
  "templates list": async (page) => void (await page.goto("/templates")),
  "new project": async (page) => {
    await page.goto("/projects");
    await listAnswered(page);
    await page.getByRole("button", { name: "New project" }).first().click();
  },
  "new workflow": async (page) => {
    await page.goto("/workflows");
    await listAnswered(page);
    await page.getByRole("button", { name: "New workflow" }).first().click();
  },
  "template copy": async (page) => {
    await page.goto("/templates");
    await page.getByRole("button", { name: /^Make a copy of/ }).first().click();
  },
  "new connection": async (page) => void (await page.goto("/connections/new")),
  "saved connection": async (page) => void (await page.goto(`/connections/${CONNECTION.id}`)),
  "PostGIS import": async (page) => {
    const dialog = await addData(page, /^PostGIS/);
    await dialog.getByRole("button", { name: /Berlin traffic database/ }).click();
    await dialog.getByRole("button", { name: /^roads/i }).click();
    await dialog.getByRole("button", { name: "Filter or row limit" }).click();
  },
  "OpenStreetMap import": async (page) => void (await addData(page, /^OpenStreetMap/)),
  "Overture import": async (page) => {
    const dialog = await addData(page, /^Overture Maps/);
    await dialog.getByText("Boundaries", { exact: true }).click();
    await dialog.getByLabel("Country", { exact: true }).selectOption("DE");
  },
  "link import": async (page) => {
    const dialog = await addData(page, /^Files/);
    await dialog.getByRole("tab", { name: "From URL" }).or(dialog.getByRole("button", { name: "From URL" })).first().click();
  },
  "settings general": async (page) => void (await page.goto("/settings/general")),
  "settings account": async (page) => void (await page.goto("/settings/account")),
  "settings limits": async (page) => void (await page.goto("/settings/limits")),
  "settings maps": async (page) => void (await page.goto("/settings/maps")),
  "settings data": async (page) => void (await page.goto("/settings/data")),
  "settings libraries": async (page) => {
    await page.goto("/settings/libraries");
    await page.getByRole("button", { name: "Add a palette" }).click();
    await page.getByRole("button", { name: "Add a style" }).click();
  },
  "settings publishing": async (page) => void (await page.goto("/settings/publishing")),
  "settings assistant": async (page) => void (await page.goto("/settings/assistant")),
  "settings workflows": async (page) => void (await page.goto("/settings/workflows")),
  "settings security": async (page) => void (await page.goto("/settings/security")),
  "settings tokens": async (page) => {
    await page.goto("/settings/tokens");
    const card = page.getByRole("region", { name: "API / MCP tokens" });
    await card.getByRole("textbox").first().fill(`Notebook ${Date.now()}`);
    await card.getByRole("button", { name: "Create token" }).click();
  },
  "invite user": async (page) => {
    await page.goto("/users");
    await page.getByRole("button", { name: "Invite", exact: true }).click();
  },
  "project home": async (page, w) => {
    await page.goto(`/projects/${w.project}`);
    await page.getByRole("button", { name: /note/i }).first().click();
  },
  "project rename": async (page, w) => {
    await page.goto(`/projects/${w.project}`);
    await page.getByTitle(`Rename ${w.projectName}`).click();
  },
  "share a project": async (page, w) => {
    await page.goto(`/projects/${w.project}`);
    await page.getByRole("button", { name: "Share", exact: true }).click();
  },
  "export a project": async (page, w) => {
    await page.goto(`/projects/${w.project}`);
    await page.getByRole("button", { name: "Export project" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /Next|Continue/ }).click();
  },
  "add items to a project": async (page, w) => {
    await page.goto(`/projects/${w.project}`);
    await page.getByRole("button", { name: /^Add/ }).first().click();
  },
  "add to a project": async (page) => {
    await page.goto("/maps");
    await page.getByRole("button", { name: /project/i }).filter({ hasNotText: "All projects" }).last().click();
    await page.getByRole("dialog").getByText("New project", { exact: true }).click();
  },
  "add to a map": async (page, w) => {
    await page.goto(`/tables/${w.table}`);
    await page.getByRole("button", { name: /Add to (a )?map/ }).first().click();
  },
  "sql page": async (page) => void (await page.goto("/sql")),
  "save as dataset": async (page, w) => {
    await page.goto("/sql");
    await page.locator(`[data-name="${w.table}"]`).hover();
    await page.locator(`[data-name="${w.table}"]`).getByRole("button", { name: "Open as SQL", exact: true }).click();
    // Opening it has run it; a second run would close the form again.
    await expect(page.getByRole("region", { name: "Results" }).getByText("24 rows")).toBeVisible();
    await page.getByRole("button", { name: "Save as dataset" }).click();
    await expect(page.getByRole("group", { name: "Save as dataset" })).toBeVisible();
  },
  "builder layers": (page, w) => builder(page, w),
  "builder style": layerPanel,
  "label section": async (page, w) => {
    await layerPanel(page, w);
    await page.getByLabel("Label text").selectOption("name");
    await page.getByLabel("Label text").scrollIntoViewIfNeeded();
  },
  "palette": async (page, w) => {
    await layerPanel(page, w);
    await page.getByLabel("Fill color attribute").selectOption("riders");
    await page.getByRole("button", { name: /palette/i }).first().click();
  },
  "filters": async (page, w) => {
    await layerPanel(page, w);
    const add = page.getByRole("button", { name: "+ Add filter" }), search = page.getByLabel("Search fields");
    await add.click();
    await expect(search).toBeVisible();
    // Offered until the layer has a filter on it.
    const riders = search.locator("xpath=../..").getByRole("button", { name: /riders/ });
    if (await riders.count()) {
      await riders.click();
      await add.click();
    }
  },
  "layer rename": async (page, w) => {
    await builder(page, w);
    await page.locator("[data-layer-select]").first().dblclick();
  },
  "map rename": async (page, w) => {
    await builder(page, w);
    await page.getByTitle(/^Rename/).first().click();
  },
  "add a layer": async (page, w) => {
    await builder(page, w);
    await page.getByRole("button", { name: /Add (a )?layer/ }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: /^Tables/ }).click();
    await page.getByRole("group", { name: "Tables" }).getByRole("button", { name: w.table }).click();
  },
  "export image": async (page, w) => {
    await builder(page, w);
    await page.getByRole("button", { name: "Export", exact: true }).click();
    await page.getByRole("menuitem", { name: /Image/ }).click();
  },
  "assistant": async (page, w) => {
    await builder(page, w);
    await page.getByRole("button", { name: /assistant/i }).first().click();
  },
  "publish": async (page, w) => {
    await builder(page, w);
    await page.getByRole("button", { name: "Publish", exact: true }).click();
  },
  "widget editor": async (page, w) => {
    await builder(page, w, "Widgets");
    await page.getByRole("group", { name: "Kinds widget" }).or(page.getByLabel("Kinds widget")).first().click();
  },
  "builder legend": async (page, w) => builder(page, w, "Legend"),
  "custom basemap": async (page, w) => {
    await builder(page, w, "Basemap");
    await page.getByRole("button", { name: /custom|your own/i }).first().click();
  },
  "tool settings": async (page, w) => {
    await layerPanel(page, w);
    await page.locator("[data-tools-control]").click();
    await page.locator("[data-operation='buffer']").click();
  },
  "workflow step": (page, w) => openStep(page, w, `ff_near_${runId}`),
  /* The fullest row there is: a calculation, its column, a name and Remove. */
  "tool calculation": async (page, w) => {
    await layerPanel(page, w);
    await page.locator("[data-tools-control]").click();
    await page.locator("[data-operation='spatial_join']").click();
    await page.locator("[data-carry-add]").click();
    await page.locator("[data-carry-aggregate='0']").selectOption("sum");
    await page.locator("[data-carry-as='0']").fill("riders_here");
    await page.locator("[data-carry-as='0']").scrollIntoViewIfNeeded();
  },
  "step calculation": async (page, w) => {
    await openStep(page, w, `ff_joined_${runId}`);
    await page.locator("[data-carry-as='0']").scrollIntoViewIfNeeded();
  },
  "set geometry": async (page, w) => {
    await page.goto(`/tables/${w.plain}`);
    await page.getByRole("button", { name: /Set geometry/ }).first().click();
  },
};

/** A field by the name above it or the one it is read by. */
export const fieldNamed = (scope: Page | Locator, name: string): Locator =>
  scope.getByLabel(new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`)).and(scope.locator("input, select, textarea")).last();

export type FieldLook = {
  /** Its name's words, look and place: above the field or beside it. */
  name: { size: string; weight: string; case: string; ink: string; above: boolean } | null;
  ground: string; edge: string; ink: string; height: number; width: number; disabled: boolean;
  /** What the tokens come to where the field stands. */
  tone: { typed: string; held: string; ink: string; quiet: string; red: string; amber: string; resting: string; focused: string };
};

/** How a field and its name are drawn, and what the app's tokens are there. */
export const lookOf = (field: Locator): Promise<FieldLook> =>
  field.evaluate((el: HTMLInputElement) => {
    const token = (name: string) => {
      const probe = document.createElement("i");
      probe.style.color = `var(${name})`;
      el.parentElement!.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    };
    const label = el.labels?.[0];
    const words = label && document.createTreeWalker(label, NodeFilter.SHOW_TEXT, (n) => (n.textContent!.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP)).nextNode()?.parentElement;
    const box = el.getBoundingClientRect(), drawn = getComputedStyle(el);
    const named = words ? getComputedStyle(words) : null;
    return {
      name: named && words ? {
        size: named.fontSize, weight: named.fontWeight, case: named.textTransform, ink: named.color,
        above: words.getBoundingClientRect().bottom <= box.top,
      } : null,
      ground: drawn.backgroundColor, edge: drawn.borderTopColor, ink: drawn.color, height: box.height, width: box.width, disabled: el.disabled,
      tone: { typed: token("--bg-panel"), held: token("--bg-raised"), ink: token("--fg"), quiet: token("--fg-muted"), red: token("--danger"), amber: token("--warn"), resting: token("--border"), focused: token("--accent") },
    };
  });

/** Every ring around what has the focus: on the element itself and on each
 * box around it, inside the page's own part. */
export const rings = (page: Page): Promise<{ on: string; color: string; offset: string; width: string; radius: string }[]> =>
  page.evaluate(() => {
    const found: { on: string; color: string; offset: string; width: string; radius: string }[] = [];
    for (let el = document.activeElement as HTMLElement | null; el && el !== document.body; el = el.parentElement) {
      const drawn = getComputedStyle(el);
      if (drawn.outlineStyle === "none" || drawn.outlineWidth === "0px") continue;
      found.push({ on: el === document.activeElement ? "field" : "box", color: drawn.outlineColor, offset: drawn.outlineOffset, width: drawn.outlineWidth, radius: drawn.borderTopLeftRadius });
    }
    return found;
  });

/** What stands under a field that is wrong. */
export const problemOf = (field: Locator): Promise<{ text: string; size: string; gap: number; role: string | null; sign: boolean; red: boolean; focused: boolean } | null> =>
  field.evaluate((el: HTMLInputElement) => {
    if (el.getAttribute("aria-invalid") !== "true") return null;
    const id = el.getAttribute("aria-describedby")?.split(" ")[0];
    const message = id ? document.getElementById(id) : null;
    if (!message) return null;
    const probe = document.createElement("i");
    probe.style.color = "var(--danger)";
    el.parentElement!.append(probe);
    const red = getComputedStyle(probe).color;
    probe.remove();
    return {
      text: message.textContent ?? "", size: getComputedStyle(message).fontSize,
      gap: Math.round(message.getBoundingClientRect().top - el.getBoundingClientRect().bottom),
      role: message.getAttribute("role"), sign: message.querySelector("svg") !== null,
      red: getComputedStyle(el).borderTopColor === red, focused: document.activeElement === el,
    };
  });
