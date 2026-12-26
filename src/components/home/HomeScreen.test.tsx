import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetTemplatesForTests } from "../templates/list-memory";
import type { TemplateCard, TemplateList } from "@/lib/templates/card";
import type { MapOverview, TableListing } from "../api";
import { SignedIn } from "../sharing/signed-in";
import type { PersonLabel } from "../sharing/people";
import { HostEvent, installDomHost, type HostElement } from "../testing/dom-host";
import type { WorkflowListing } from "../workflow-model";
import { HomeScreen } from "./HomeScreen";
import { BUILT_IN_PICTURE_BASEMAPS } from "@/lib/test-support/basemaps";

/**
 * Home's screen over fake reads answering through fetch, as the signed-in
 * account. Each list is read once, as its own state; a read can be held
 * to answer later or fail. The expected words, leads and requests are
 * written here, never read from the module under test.
 */

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push, replace: vi.fn() }),
  usePathname: () => "/",
}));
vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light", toggle: vi.fn() }) }));
// The instance's name as the shell's one store holds it (the store's own
// read is held by its tests); a test names the instance here.
const instance = vi.hoisted(() => ({ name: null as string | null }));
vi.mock("../shell/path-model", async (original) => ({
  ...(await original<typeof import("../shell/path-model")>()),
  useInstanceName: () => instance.name,
}));
// A link as the browser holds it; the framework's prefetching needs a browser.
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

/* The hosted dialogs are their own surfaces, held by their own tests: here
   they record what Home hands them. */
const hosted = vi.hoisted(() => ({
  copying: [] as string[],
  addData: null as null | {
    open: boolean;
    projectId?: string | null;
    onTableCreated: (table: unknown) => void;
    onPostgisTableCreated: (table: unknown) => void;
    onSkipped: (skipped: unknown[]) => void;
    onClose: () => void;
  },
  queue: null as null | { projectId?: string | null; onSettled?: (report: unknown) => void; onFileImported?: () => void },
  /** How often Home cleared the upload queue, and stopped its files not
   * started; what the queue answers meanwhile. */
  resets: 0,
  dismisses: 0,
  upload: { settled: true, stopped: 0 },
}));
vi.mock("../templates/TemplateCopyDialog", () => ({
  TemplateCopyDialog: ({ id }: { id: string }) => {
    hosted.copying.push(id);
    return null;
  },
}));
vi.mock("../AddDataDialog", () => ({
  AddDataDialog: (props: NonNullable<typeof hosted.addData>) => {
    hosted.addData = props;
    return props.open ? <div data-add-data-dialog /> : null;
  },
}));
vi.mock("../use-upload-queue", () => ({
  useUploadQueue: (options: NonNullable<typeof hosted.queue>) => {
    hosted.queue = options;
    return {
      entries: [], settled: hosted.upload.settled, projectId: null,
      dismiss: () => { hosted.dismisses += 1; return hosted.upload.stopped; },
      reset: () => { hosted.resets += 1; },
      current: () => ({ settled: hosted.upload.settled }),
    };
  },
}));

const ADA: PersonLabel = { name: "Ada Lovelace", sqlName: "ada" };
const BO: PersonLabel = { name: "Bo Brandt", sqlName: "bo" };
const at = (d: number) => `2026-10-${String(d).padStart(2, "0")}T09:00:00.000Z`;

function map(id: string, f: { owner?: PersonLabel; by?: PersonLabel | null; changed?: string; project?: string | null } = {}): MapOverview {
  const owner = f.owner ?? ADA;
  const changed = f.changed ?? at(1);
  return JSON.parse(JSON.stringify({
    id, name: `Map ${id}`, projectId: f.project ?? null, owner, home: owner.sqlName,
    layerCount: 2, layerColors: [], hasThumbnail: true, pictureState: "current", pictureVersion: `server-${id}`,
    published: false, publishToken: null,
    createdAt: at(1), updatedAt: changed, editRevision: `rev-${id}`,
    lastChangedAt: changed, lastChangedBy: f.by === undefined ? owner : f.by,
  })) as MapOverview;
}

function wf(
  id: string,
  f: { owner?: PersonLabel; by?: PersonLabel | null; changed?: string; project?: string | null; again?: number } = {},
): WorkflowListing {
  const owner = f.owner ?? ADA;
  const changed = f.changed ?? at(1);
  const again = f.again ?? 0;
  return JSON.parse(JSON.stringify({
    id, name: `Flow ${id}`, origin: "workflow", projectId: f.project ?? null, owner, home: owner.sqlName,
    createdAt: at(1), updatedAt: changed, editRevision: `rev-${id}`,
    lastChangedAt: changed, lastChangedBy: f.by === undefined ? owner : f.by,
    summary: { nodes: 3, sources: 1, liveOutputs: 1, status: again > 0 ? "run_again" : "up_to_date", count: again },
    steps: [],
  })) as WorkflowListing;
}

function table(id: string, f: { owner?: PersonLabel; imported?: string; projects?: string[] } = {}): TableListing {
  const owner = f.owner ?? ADA;
  return JSON.parse(JSON.stringify({
    id, name: `table_${id}`, qualifiedName: `table_${id}`, projectIds: f.projects ?? [], owner,
    rowCount: 10, geometryColumn: null, geometryType: null, sizeBytes: 100,
    createdAt: at(1), importedAt: f.imported ?? at(1),
  })) as TableListing;
}

/** A project as the projects list answers it, with how Ada stands to it. */
const project = (id: string, role: "owner" | "editor" | "viewer") =>
  ({ id, name: `Project ${id}`, role, createdAt: at(1), updatedAt: at(1) });

function card(id: string, title: string, more: Partial<TemplateCard> = {}): TemplateCard {
  return {
    id, kind: "map", version: 1, title, question: `What does ${title} show?`, place: "Hamburg",
    tags: ["First map", "3D", "Widgets"], dataDate: "2026",
    sources: [
      { name: "Hamburg Port Authority", licence: "CC-BY-4.0", credit: "Soundings courtesy of the Hamburg Port Authority." },
      { name: "OpenStreetMap", licence: "ODbL-1.0", credit: "© OpenStreetMap contributors" },
    ],
    steps: null, origin: "shipped", installed: 1, listed: null, present: true, size: 1, picture: "kept", ...more,
  };
}

const TEMPLATES: TemplateList = {
  templates: [card("harbour", "Harbour depths"), card("trees", "Street trees"), card("storms", "Storm tracks")],
  catalogue: { state: "off", host: null, folder: false, readAt: null, reason: null, status: null },
  downloads: { versions: 0, bytes: 0 },
};

/** What each read answers; a function answers when the test says. */
type Answer = unknown | (() => Promise<Response>);
let answers: Record<string, Answer>;
let fetchSpy: ReturnType<typeof vi.fn>;
let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let container: HostElement;

const LISTS: Record<string, string> = {
  "/api/maps": "maps",
  "/api/recipes?origin=workflow": "workflows",
  "/api/tables": "tables",
  "/api/projects": "projects",
  "/api/templates": "templates",
};

beforeEach(() => {
  forgetTemplatesForTests();
  nav.push.mockReset();
  instance.name = null;
  hosted.copying = [];
  hosted.addData = null;
  hosted.queue = null;
  hosted.resets = 0;
  hosted.dismisses = 0;
  hosted.upload = { settled: true, stopped: 0 };
  answers = {
    maps: [] as MapOverview[],
    workflows: { recipes: [] as WorkflowListing[] },
    tables: [] as TableListing[],
    projects: [],
    templates: TEMPLATES,
    operations: { operations: [] },
  };
  fetchSpy = vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === "POST") return posts(url, init);
    const run = /^\/api\/recipes\/([^/]+)\/runs\/([^/]+)$/.exec(url);
    if (run) {
      const answer = answers[`run:${run[2]}`];
      return typeof answer === "function" ? (answer as () => Promise<Response>)() : Response.json(answer);
    }
    const runs = /^\/api\/recipes\/([^/]+)\/runs$/.exec(url);
    if (runs) {
      const answer = answers[`runs:${runs[1]}`] ?? { runs: [] };
      return typeof answer === "function" ? (answer as () => Promise<Response>)() : Response.json(answer);
    }
    const key = LISTS[url] ?? (url === "/api/operations" ? "operations" : null);
    if (key === null) return Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });
    const answer = answers[key];
    return typeof answer === "function" ? (answer as () => Promise<Response>)() : Response.json(answer);
  });
  vi.stubGlobal("fetch", fetchSpy);
  host = installDomHost();
  // An import's notice clears itself on the window's timer.
  Object.assign(host.window, { setTimeout, clearTimeout });
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  vi.unstubAllGlobals();
});

/** The creates Home sends: a new map, a new workflow. */
let posts: (url: string, init: RequestInit) => Promise<Response>;
beforeEach(() => {
  posts = async (url) => {
    if (url === "/api/maps") return Response.json({ id: "new-map" });
    if (url === "/api/recipes") return Response.json({ recipe: { id: "new-flow" } });
    return Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });
  };
});

async function settle() {
  for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
async function open(person: PersonLabel | null = ADA) {
  await act(async () => root.render(<SignedIn account={person}><HomeScreen pictureBasemaps={BUILT_IN_PICTURE_BASEMAPS} /></SignedIn>));
  await settle();
}
const welcome = () => container.querySelectorAll("h1").map((h) => h.textContent);
const listCalls = () => fetchSpy.mock.calls.map(([url]) => String(url)).filter((url) => url in LISTS);
const calls = (url: string, method = "GET") =>
  fetchSpy.mock.calls.filter(([u, init]) => String(u) === url && ((init as RequestInit | undefined)?.method ?? "GET") === method);
const headings = () => container.querySelectorAll("h2").map((h) => h.textContent);
const leadKind = () => container.querySelector("[data-lead]")?.getAttribute("data-lead") ?? null;
const leadPlace = () => container.querySelector("[data-lead]")!;
const field = (name: string) => leadPlace().querySelector(`[data-field="${name}"]`)?.textContent ?? null;
const start = () => container.querySelector("[data-start]")!;
const startActions = () => start().querySelectorAll("[data-start-action]").map((a) => a.textContent);
const button = (name: string) => container.querySelectorAll("button").find((b) => b.getAttribute("aria-label") === name || b.textContent === name)!;
const named = (name: string) => container.querySelectorAll("[aria-label]").filter((e) => e.getAttribute("aria-label") === name);
const inLead = (name: string) => leadPlace().querySelectorAll("[aria-label]").filter((e) => e.getAttribute("aria-label") === name);
const shelf = () => container.querySelector('[data-shelf="shown"]');
const shelfCards = () => shelf()?.querySelectorAll("[data-template]").map((c) => c.getAttribute("data-template")) ?? [];

/** A read answering only when the test releases it, or failing then. */
function held() {
  let release!: (response: Response) => void;
  const answer = () => new Promise<Response>((resolve) => { release = resolve; });
  return {
    answer,
    release: (body: unknown) => release(Response.json(body)),
    fail: (message = "The workflows couldn't be read.") => release(Response.json({ error: { code: "internal", message } }, { status: 500 })),
  };
}
async function press(element: HostElement) {
  await act(async () => { element.click(); });
  await settle();
}

describe("Home's welcome and reads", () => {
  it("greets the person by the first word of their display name, with no lead of their own yet", async () => {
    await open();
    expect(welcome()).toEqual(["Welcome, Ada"]);
  });

  it("says welcome back once their own last change leads", async () => {
    answers.maps = [map("m1")];
    await open();
    expect(welcome()).toEqual(["Welcome back, Ada"]);
  });

  it("greets without a name when the shell knows nobody", async () => {
    await open(null);
    expect(welcome()).toEqual(["Welcome"]);
  });

  it("reads each list once, as its own request", async () => {
    await open();
    expect(listCalls().sort()).toEqual([
      "/api/maps", "/api/projects", "/api/recipes?origin=workflow", "/api/tables", "/api/templates",
    ]);
  });
});

describe("the lead", () => {
  it("leads a person who reaches nothing with the first template, wide, its mark, place, sources, title, question, two tags and both actions", async () => {
    await open();
    expect(leadKind()).toBe("template");
    expect(headings()).toEqual(["Start with a template", "Or start your own", "What Dezfil can do"]);
    expect(field("mark")).toBe("Template");
    expect(field("place")).toBe("Hamburg");
    expect(field("sources")).toBe("Hamburg Port Authority · OpenStreetMap");
    expect(field("title")).toBe("Harbour depths");
    expect(field("question")).toBe("What does Harbour depths show?");
    expect(leadPlace().querySelector('[data-field="tags"]')!.querySelectorAll("span").map((t) => t.textContent)).toEqual(["First map", "3D"]);
    expect(leadPlace().querySelector("img")?.getAttribute("src")).toBe("/api/templates/harbour/picture?v=1&theme=light&width=1280");
    // The lead is one link named for the template, then Open and Make a copy, the copy the primary.
    expect(named("Open Harbour depths").map((e) => e.getAttribute("role") ?? e.tagName.toLowerCase())).toEqual(["link", "button"]);
    expect(button("Open Harbour depths").textContent).toBe("Open");
    expect(button("Make a copy of Harbour depths").textContent).toBe("Make a copy");
    expect(button("Make a copy of Harbour depths").getAttribute("data-variant")).toBe("primary");
    expect(button("Open Harbour depths").getAttribute("data-variant")).not.toBe("primary");
  });

  it("drops the fade over the template lead's picture once it is drawn, its place kept in its words", async () => {
    await open();
    const strip = leadPlace().querySelector("[data-strip]")!;
    const img = strip.querySelector("img")!;
    expect(img.hasAttribute("data-loaded")).toBe(false);
    await act(async () => { img.dispatchEvent(new HostEvent("load")); });
    expect(img.hasAttribute("data-loaded")).toBe(true);
    expect(strip.querySelector('[data-field="place"]')).toBeNull();
    expect(leadPlace().querySelector('[data-field="place"]')!.textContent).toBe("Hamburg");
  });

  it("says the template's sources on a credit line of their own at the foot of its words, as a Templates card does, the credits in full in its hint", async () => {
    await open();
    const sources = leadPlace().querySelector('[data-field="sources"]')!;
    // The place stands alone on its line.
    expect(leadPlace().querySelector('[data-field="place"]')!.closest("p")!.textContent).toBe("Hamburg");
    // The credit line is the last of the lead's words, after the tags.
    const words = leadPlace().querySelector('[data-field="title"]')!.parentElement!;
    expect(words.children.map((c) => c.getAttribute("data-field"))).toEqual(["place", "title", "question", "tags", "sources"]);
    expect(sources.tagName).toBe("P");
    expect(sources.textContent).toBe("Hamburg Port Authority · OpenStreetMap");
    expect(sources.getAttribute("data-hint")).toBe(
      "Soundings courtesy of the Hamburg Port Authority. (CC-BY-4.0) · © OpenStreetMap contributors (ODbL-1.0)",
    );
    // Drawn as a Templates card draws its credit line: the card below's.
    const credit = shelf()!.querySelector('[data-template="trees"]')!.querySelector('[data-field="credit"]')!;
    expect(sources.getAttribute("class")).toBe(credit.getAttribute("class"));
  });

  it("opens the template's page from the card and from Open, and hands Make a copy its id", async () => {
    await open();
    await press(named("Open Harbour depths")[0]);
    expect(nav.push).toHaveBeenLastCalledWith("/templates/harbour");
    nav.push.mockReset();
    await press(button("Open Harbour depths"));
    expect(nav.push).toHaveBeenCalledWith("/templates/harbour");
    expect(hosted.copying).toEqual([]);
    await press(button("Make a copy of Harbour depths"));
    expect(hosted.copying.at(-1)).toBe("harbour");
  });

  it("draws a workflow example's lead as its graph, not a picture", async () => {
    answers.templates = { ...TEMPLATES, templates: [card("reach", "Market reach", {
      kind: "workflow", picture: "not_kept",
      steps: [{ id: "near", operation: "nearest", output: "block_nearest", reads: ["blocks", "markets"] }],
    }), ...TEMPLATES.templates] };
    await open();
    expect(field("title")).toBe("Market reach");
    expect(leadPlace().querySelector("img")).toBeNull();
    expect(leadPlace().querySelectorAll("svg").some((svg) => svg.getAttribute("viewBox") === "0 0 280 92")).toBe(true);
  });

  it("leads with the person's own last change as Continue, the taller card with its picture, and Start beside it", async () => {
    answers.maps = [map("m1")];
    await open();
    expect(leadKind()).toBe("continue");
    expect(headings()).toEqual(["Continue", "Start", "From the templates"]);
    const card = named("Open Map m1")[0];
    expect(card.getAttribute("role")).toBe("link");
    // The picture is the card's sized strip, taller than a project home's 112.
    const strip = card.descendants().find((e) => e.style.height !== undefined);
    expect(Number.parseInt(String(strip?.style.height), 10)).toBeGreaterThan(112);
    expect(leadPlace().querySelector("[data-owner-pill]")).toBeNull();
    expect(field("title")).toBeNull();
    await press(card);
    expect(nav.push).toHaveBeenCalledWith("/maps/m1");
  });

  it("puts a shared workflow the person changed last in Continue wearing its owner, its run read once", async () => {
    answers.maps = [map("m1", { changed: at(1) })];
    answers.workflows = { recipes: [wf("w1", { owner: BO, by: ADA, changed: at(3), project: "p1" })] };
    answers["runs:w1"] = { runs: [] };
    await open();
    expect(leadKind()).toBe("continue");
    expect(named("Open Flow w1")).toHaveLength(1);
    expect(leadPlace().querySelector("[data-owner-pill]")?.getAttribute("aria-label")).toBe("Shared by Bo Brandt");
    expect(leadPlace().textContent).toContain("Never run");
    expect(calls("/api/recipes/w1/runs")).toHaveLength(1);
  });

  it("shows the glyph on a workflow's card while its run is read, never Never run", async () => {
    answers.workflows = { recipes: [wf("w1")] };
    const runs = held();
    answers["runs:w1"] = runs.answer;
    await open();
    expect(leadKind()).toBe("continue");
    expect(leadPlace().textContent).not.toContain("Never run");
    expect(leadPlace().textContent).toContain("—");
    runs.release({ runs: [] });
    await settle();
    expect(leadPlace().textContent).toContain("Never run");
  });

  it("gives a newcomer who reaches shared work but changed none of it the template lead", async () => {
    answers.maps = [map("m1", { owner: BO, project: "p1" })];
    answers.workflows = { recipes: [wf("w1", { owner: BO, project: "p1" })] };
    await open();
    expect(leadKind()).toBe("template");
    expect(container.querySelectorAll("h1").map((h) => h.textContent)).toEqual(["Welcome, Ada"]);
  });

  it("stands the four start actions in one row under the welcome when nothing leads", async () => {
    answers.templates = { ...TEMPLATES, templates: [] };
    await open();
    expect(leadKind()).toBeNull();
    expect(headings()).toEqual(["Start"]);
    expect(start().getAttribute("data-start-form")).toBe("row");
    expect(startActions()).toEqual(["New map", "Add data", "New workflow", "Open SQL"]);
  });

  it("leaves no lead when the template list failed and nothing of the person's leads", async () => {
    answers.templates = () => Promise.resolve(Response.json({ error: { code: "internal", message: "No." } }, { status: 500 }));
    await open();
    expect(leadKind()).toBeNull();
    expect(start().getAttribute("data-start-form")).toBe("row");
  });
});

describe("the lead waits for both the maps and the workflows", () => {
  it("puts neither a template nor Continue in the lead's place while the workflows are read, then their failure with Try again", async () => {
    answers.maps = [map("m1", { changed: at(1) })];
    const workflows = held();
    answers.workflows = workflows.answer;
    await open();
    // Pending: the shipped pending line where the lead goes, no template, no Continue.
    expect(leadKind()).toBe("pending");
    expect(leadPlace().querySelector('[role="status"]')).not.toBeNull();
    expect(inLead("Open Harbour depths")).toEqual([]);
    expect(named("Open Map m1")).toEqual([]);
    expect(headings()).not.toContain("Start with a template");
    expect(headings()).not.toContain("Continue");
    // The templates below stand meanwhile, the first four of the list,
    // none left out until a lead is chosen.
    expect(shelfCards()).toEqual(["harbour", "trees", "storms"]);
    expect(start().getAttribute("data-start-form")).toBe("pair");
    expect(startActions()).toEqual(["New map", "Add data", "New workflow", "Open SQL"]);

    workflows.fail();
    await settle();
    expect(leadKind()).toBe("failed");
    expect(leadPlace().querySelector('[role="alert"]')?.textContent).toContain("The workflows couldn't be read.");
    expect(inLead("Open Harbour depths")).toEqual([]);
    expect(inLead("Open Map m1")).toEqual([]);
    expect(startActions()).toEqual(["New map", "Add data", "New workflow", "Open SQL"]);
    // The templates below stand, the first four of the list, none left out.
    expect(shelfCards()).toEqual(["harbour", "trees", "storms"]);

    // Try again asks the workflows alone again, and the expected lead stands.
    answers.workflows = { recipes: [wf("w2", { changed: at(3) })] };
    const before = calls("/api/maps").length;
    await press(button("Try again"));
    expect(calls("/api/recipes?origin=workflow")).toHaveLength(2);
    expect(calls("/api/maps")).toHaveLength(before);
    expect(leadKind()).toBe("continue");
    expect(named("Open Flow w2")).toHaveLength(1);
  });

  it("brings the template lead after Try again when the person has no change of their own", async () => {
    answers.workflows = () => Promise.resolve(Response.json({ error: { code: "internal", message: "The workflows couldn't be read." } }, { status: 500 }));
    await open();
    expect(leadKind()).toBe("failed");
    expect(inLead("Open Harbour depths")).toEqual([]);
    answers.workflows = { recipes: [] };
    await press(button("Try again"));
    expect(leadKind()).toBe("template");
    expect(named("Open Harbour depths")).toHaveLength(2);
  });
});

describe("Start", () => {
  it("offers the four start actions two by two beside the lead", async () => {
    await open();
    expect(start().getAttribute("data-start-form")).toBe("pair");
    expect(startActions()).toEqual(["New map", "Add data", "New workflow", "Open SQL"]);
    const sql = start().querySelector('[data-start-action="sql"]')!;
    expect(sql.tagName).toBe("A");
    expect(sql.getAttribute("href")).toBe("/sql");
  });

  it("makes one unfiled map with the instance's defaults under a double press, and opens the builder on it", async () => {
    let answer!: (response: Response) => void;
    posts = (url) => (url === "/api/maps" ? new Promise((resolve) => { answer = resolve; }) : Promise.resolve(Response.json({})));
    await open();
    const tile = start().querySelector('[data-start-action="new-map"]')!;
    await act(async () => { tile.click(); tile.click(); });
    await settle();
    await act(async () => { tile.click(); });
    expect(calls("/api/maps", "POST")).toHaveLength(1);
    expect(JSON.parse(String((calls("/api/maps", "POST")[0][1] as RequestInit).body))).toEqual({ name: "Untitled map" });
    answer(Response.json({ id: "new-map" }));
    await settle();
    expect(nav.push).toHaveBeenCalledWith("/maps/new-map");
  });

  it("opens Add data on Home, filed nowhere, and re-reads the datasets when a table lands or a batch settles", async () => {
    await open();
    expect(hosted.addData?.open).toBe(false);
    expect(hosted.queue?.projectId).toBeNull();
    await press(start().querySelector('[data-start-action="add-data"]')!);
    expect(hosted.addData?.open).toBe(true);
    expect(hosted.addData?.projectId ?? null).toBeNull();
    expect(calls("/api/tables")).toHaveLength(1);
    await act(async () => { hosted.addData!.onTableCreated({ name: "stations" }); });
    await settle();
    expect(calls("/api/tables")).toHaveLength(2);
    expect(hosted.addData?.open).toBe(false);
    await act(async () => {
      hosted.queue!.onSettled!({ tables: [{ name: "parcels" }], files: 1, failed: 0, unconfirmed: 0, notStarted: 0, entries: [], skips: [] });
    });
    await settle();
    expect(calls("/api/tables")).toHaveLength(3);
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("says how an upload ended when Add data was closed during it, and clears the settled batch", async () => {
    const notices = () => container.querySelectorAll('[role="status"]').map((n) => n.textContent);
    const report = (over: Record<string, unknown>) => ({
      files: 1, imported: 0, failed: 0, unconfirmed: 0, notStarted: 0, entries: [], tables: [], skips: [], dismissed: false, batch: 1, ...over,
    });
    await open();
    // Open, the dialog keeps a batch that did not land cleanly, its notes
    // readable there: nothing is said on Home, nothing cleared.
    await press(start().querySelector('[data-start-action="add-data"]')!);
    await act(async () => {
      hosted.queue!.onSettled!(report({ files: 2, imported: 1, failed: 1, tables: [{ name: "stations" }], entries: [{ name: "stations.csv", state: "imported" }, { name: "broken.csv", state: "failed" }] }));
    });
    await settle();
    expect(hosted.addData?.open).toBe(true);
    expect(notices()).toEqual([]);
    expect(hosted.resets).toBe(0);
    // Closed during the next upload: its failure, its unconfirmed file and
    // its skipped members are said on Home once it settles, and the
    // settled batch is cleared so the next open starts fresh.
    hosted.upload = { settled: false, stopped: 0 };
    await act(async () => { hosted.addData!.onClose(); });
    await settle();
    expect(hosted.addData?.open).toBe(false);
    await act(async () => {
      hosted.queue!.onSettled!(report({
        files: 3, imported: 1, failed: 1, unconfirmed: 1, tables: [{ name: "parcels" }],
        entries: [{ name: "parcels.gpkg", state: "imported" }, { name: "roads.csv", state: "failed" }, { name: "rivers.zip", state: "unconfirmed" }],
        skips: [{ source: "parcels.gpkg", layer: "styles", reason: "no geometry" }],
      }));
    });
    await settle();
    expect(notices()).toEqual([]);
    expect(container.querySelectorAll('[role="alert"]').map((n) => [n.getAttribute("data-tone"), n.querySelector("p")?.textContent])).toEqual([
      ["warn", "1 table ready. · roads.csv could not be imported · rivers.zip unconfirmed, check the listing. Skipped 1 member: parcels.gpkg: styles (no geometry)"],
    ]);
    expect(hosted.resets).toBe(1);
    // A clean batch settling after the dialog closed is said too.
    await act(async () => {
      hosted.queue!.onSettled!(report({ imported: 1, tables: [{ name: "wells" }], entries: [{ name: "wells.csv", state: "imported" }] }));
    });
    await settle();
    expect(notices()).toEqual(["wells is ready."]);
    expect(hosted.resets).toBe(2);
  });

  describe("the next step after an upload", () => {
    const settled = (tables: Record<string, unknown>[], over: Record<string, unknown> = {}) => act(async () => {
      hosted.queue!.onSettled!({ files: 1, imported: 1, failed: 0, unconfirmed: 0, notStarted: 0, entries: [], tables, skips: [], dismissed: false, batch: 1, ...over });
    });
    // The lead's card has an Open of its own: these are the notice's buttons, its cross aside.
    const offered = () => [...container.querySelectorAll("[data-offers]"), ...container.querySelectorAll('[role="alert"]')]
      .flatMap((notice) => notice.querySelectorAll("button")).filter((b) => b.textContent);
    // A dialog stands in the page's body, beside Home.
    const dialogs = () => container.ownerDocument!.querySelectorAll('[role="dialog"]').map((d) => d.getAttribute("aria-label"));

    it("puts one file's dataset on a map, through the dialog of the Data page", async () => {
      await open();
      await settled([{ name: "cafes", geometryColumn: "geom" }]);
      expect(offered().map((b) => b.textContent)).toEqual(["Add to a map"]);
      expect(dialogs()).toEqual([]);
      await press(offered()[0]);
      expect(dialogs()).toEqual(["Add cafes to a map"]);
      expect(nav.push).not.toHaveBeenCalled();
    });

    it("offers it where the file landed with something left out", async () => {
      await open();
      await settled([{ name: "roads", geometryColumn: "geom" }], { skips: [{ source: "roads.gpkg", layer: "styles", reason: "no geometry" }] });
      expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1);
      expect(offered().map((b) => b.textContent)).toEqual(["Add to a map"]);
    });

    it("opens a dataset that has nothing to draw", async () => {
      await open();
      await settled([{ name: "price list", geometryColumn: null }]);
      expect(offered().map((b) => b.textContent)).toEqual(["Open"]);
      await press(offered()[0]);
      expect(nav.push).toHaveBeenCalledWith("/tables/price%20list");
    });

    it.each([
      ["several files", [{ name: "a", geometryColumn: "geom" }, { name: "b", geometryColumn: "geom" }], { files: 2, imported: 2 }],
      ["one file of several datasets", [{ name: "a", geometryColumn: "geom" }, { name: "b", geometryColumn: "geom" }], {}],
      ["a file that failed", [], { imported: 0, failed: 1, entries: [{ name: "a.csv", state: "failed" }] }],
    ])("offers nothing after %s", async (_what, tables, over) => {
      await open();
      await settled(tables, over);
      expect(offered()).toEqual([]);
    });

    it("goes when it is dismissed", async () => {
      await open();
      await settled([{ name: "cafes", geometryColumn: "geom" }]);
      await press(container.querySelector('[aria-label="Dismiss"]')!);
      expect(container.querySelectorAll('[role="status"]')).toHaveLength(0);
      expect(offered()).toEqual([]);
    });
  });

  it("says a settled upload in the look of its outcome: all done as a success, all failed as a failure, some of each as a warning", async () => {
    // The notice's look: the success notice, or the failure note in its tone.
    const shown = () => [
      ...container.querySelectorAll('[role="status"]').map((n) => ["success", n.textContent]),
      ...container.querySelectorAll('[role="alert"]').map((n) => [n.getAttribute("data-tone"), n.querySelector("p")?.textContent]),
    ];
    const report = (over: Record<string, unknown>) => ({
      files: 1, imported: 0, failed: 0, unconfirmed: 0, notStarted: 0, entries: [], tables: [], skips: [], dismissed: false, batch: 1, ...over,
    });
    await open();
    await act(async () => {
      hosted.queue!.onSettled!(report({ failed: 1, entries: [{ name: "roads.csv", state: "failed", error: "The file is empty." }] }));
    });
    await settle();
    expect(shown()).toEqual([["danger", "roads.csv could not be imported: The file is empty"]]);
    await act(async () => {
      hosted.queue!.onSettled!(report({
        files: 2, imported: 1, failed: 1, tables: [{ name: "wells" }],
        entries: [{ name: "wells.csv", state: "imported" }, { name: "roads.csv", state: "failed", error: "The file is empty." }],
      }));
    });
    await settle();
    expect(shown()).toEqual([["warn", "1 table ready. · roads.csv could not be imported: The file is empty"]]);
    await act(async () => {
      hosted.queue!.onSettled!(report({ imported: 1, tables: [{ name: "wells" }], entries: [{ name: "wells.csv", state: "imported" }] }));
    });
    await settle();
    expect(shown()).toEqual([["success", "wells is ready."]]);
  });

  it("keeps what an import left out until it is dismissed, from files and from a link", async () => {
    const shown = () => [
      ...container.querySelectorAll('[role="status"]').map((n) => ["success", n.textContent]),
      ...container.querySelectorAll('[role="alert"]').map((n) => [n.getAttribute("data-tone"), n.querySelector("p")?.textContent]),
    ];
    const dismiss = () => act(async () => container.querySelector('[role="alert"]')!.querySelectorAll("button").find((b) => b.getAttribute("aria-label") === "Dismiss")!.click());
    const minute = () => act(async () => { vi.advanceTimersByTime(60_000); });
    await open();
    await press(start().querySelector('[data-start-action="add-data"]')!);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      Object.assign(host.window, { setTimeout, clearTimeout });
      // Files that all landed close the dialog, and the note stays behind it.
      await act(async () => hosted.queue!.onSettled!({
        files: 1, imported: 1, failed: 0, unconfirmed: 0, notStarted: 0, entries: [], tables: [{ name: "roads" }], dismissed: false, batch: 1,
        skips: [{ source: "roads.zip", layer: "roads.shp", reason: "2 rows have no shape", imported: true }],
      }));
      expect(hosted.addData?.open).toBe(false);
      await minute();
      expect(shown()).toEqual([["warn", "roads is ready. Imported with something missing: roads.zip: roads.shp (2 rows have no shape)"]]);
      await dismiss();
      expect(shown()).toEqual([]);
      // A link says it as its answer lands, before the table it made.
      await act(async () => {
        hosted.addData!.onSkipped([{ layer: "styles", reason: "no geometry" }]);
        hosted.addData!.onTableCreated({ name: "roads" });
      });
      await minute();
      expect(shown()).toEqual([["warn", "Skipped 1 member: styles (no geometry)"]]);
      await dismiss();
      expect(shown()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("closes Add data as the Data page does: a settled batch cleared, the files not started stopped and said", async () => {
    const notices = () => container.querySelectorAll('[role="status"]').map((n) => n.textContent);
    const addData = () => start().querySelector('[data-start-action="add-data"]')!;
    await open();
    // A batch settled while open, its notes in the dialog: closing clears
    // it, so the next open never shows them again.
    await press(addData());
    await act(async () => { hosted.addData!.onClose(); });
    await settle();
    expect(hosted.addData?.open).toBe(false);
    expect([hosted.dismisses, hosted.resets]).toEqual([1, 1]);
    expect(notices()).toEqual([]);
    // Closed while a file uploads and two wait: the two are stopped and
    // said; the running batch is not cleared.
    await press(addData());
    hosted.upload = { settled: false, stopped: 2 };
    await act(async () => { hosted.addData!.onClose(); });
    await settle();
    expect([hosted.dismisses, hosted.resets]).toEqual([2, 1]);
    expect(notices()).toEqual(["Stopped. 2 queued files were not started."]);
    // A table landing from another source closes it the same way; one
    // stopped file is said in the singular.
    await press(addData());
    hosted.upload = { settled: false, stopped: 1 };
    await act(async () => { hosted.addData!.onTableCreated({ name: "stations" }); });
    await settle();
    expect(hosted.addData?.open).toBe(false);
    expect([hosted.dismisses, hosted.resets]).toEqual([3, 1]);
    expect(notices()).toEqual(["Stopped. 1 queued file was not started."]);
  });

  it("opens the New workflow dialog for an unfiled workflow, then the canvas on it", async () => {
    await open();
    await press(start().querySelector('[data-start-action="new-workflow"]')!);
    const dialog = host.document.body.querySelector('[aria-label="New workflow"]')!;
    expect(dialog).not.toBeNull();
    await press(dialog.querySelectorAll("button").find((b) => b.textContent === "Create")!);
    const sent = calls("/api/recipes", "POST");
    expect(sent).toHaveLength(1);
    expect(JSON.parse(String((sent[0][1] as RequestInit).body))).toEqual({ name: "Untitled workflow", origin: "workflow" });
    expect(nav.push).toHaveBeenCalledWith("/workflows/new-flow");
  });
});

/** A read answering its calls in turn: each step answers one call, a
 * function step when the test says, and the last step every later call. */
function inTurn(...steps: unknown[]) {
  let n = 0;
  return () => {
    const step = steps[Math.min(n, steps.length - 1)];
    n += 1;
    return typeof step === "function" ? (step as () => Promise<Response>)() : Promise.resolve(Response.json(step));
  };
}
const failing = (message: string) => () => Promise.resolve(Response.json({ error: { code: "internal", message } }, { status: 500 }));
const row = (id: string) => container.querySelector(`[data-attention="${id}"]`);
const runButton = (id: string) => row(id)?.querySelectorAll("button").find((b) => b.getAttribute("aria-label")?.startsWith("Run ")) ?? null;
const alerts = () => container.querySelectorAll('[role="alert"]').map((a) => a.querySelector("p")?.textContent ?? "");
const recentRows = () => container.querySelectorAll("[data-recent-row]");
const recentNames = () => recentRows().map((r) => r.getAttribute("aria-label"));
const metaOf = (name: string) =>
  recentRows().find((r) => r.getAttribute("aria-label")?.startsWith(name))?.querySelector("[data-recent-meta]") ?? null;
const runsReads = () => fetchSpy.mock.calls.map(([url, init]) => [String(url), (init as RequestInit | undefined)?.method ?? "GET"])
  .filter(([url, method]) => method === "GET" && /^\/api\/recipes\/[^/]+\/runs$/.test(url));

/** A run of Ada's workflow w1: the plan, narrow unless asked wide, then the
 * run the start answers with, then the run as the poll reads it, settled. */
const RUN = { id: "r1", recipeId: "w1", kind: "single", outcome: null, cancelled: false, startedAt: at(9), finishedAt: null, members: [] };
const SETTLED = { ...RUN, outcome: "succeeded", finishedAt: at(9) };
function runsOf(id: string, plan: { wide: boolean; members: string[] } = { wide: false, members: ["a"] }) {
  const sent: unknown[] = [];
  posts = async (url, init) => {
    const body = JSON.parse(String(init.body ?? "null")) as { plan?: boolean } | null;
    if (url !== `/api/recipes/${id}/runs`) return Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });
    sent.push(body);
    return Response.json(body?.plan ? { plan: { kind: "run_all", ...plan } } : { run: { ...RUN, recipeId: id } });
  };
  return sent;
}

describe("the rows to run again", () => {
  it("draw one row per workflow the person may run, a shared one wearing its owner, none for a viewed project's, and read no run history for them", async () => {
    answers.maps = [map("m1", { changed: at(5) })];
    answers.workflows = { recipes: [
      wf("w1", { again: 2, changed: at(2) }),
      wf("w2", { owner: BO, project: "p-edit", again: 1, changed: at(2) }),
      wf("w3", { owner: BO, project: "p-view", again: 1, changed: at(2) }),
      wf("w4", { changed: at(2) }),
    ] };
    answers.projects = [project("p-edit", "editor"), project("p-view", "viewer")];
    await open();
    expect(container.querySelectorAll("[data-attention]").map((r) => r.getAttribute("data-attention"))).toEqual(["w1", "w2"]);
    expect(row("w1")!.querySelector("span")!.textContent).toBe("Flow w1 has 2 nodes to run again.");
    expect(row("w1")!.querySelector("[data-owner-pill]")).toBeNull();
    expect(row("w2")!.querySelector("[data-owner-pill]")?.getAttribute("aria-label")).toBe("Shared by Bo Brandt");
    expect(runButton("w1")?.getAttribute("aria-label")).toBe("Run Flow w1");
    expect(runButton("w2")?.getAttribute("aria-label")).toBe("Run Flow w2");
    // The rows' runners are quiet and the lead is a map: no history read.
    expect(runsReads()).toEqual([]);
  });

  it("open the canvas's confirmation from Run on a wide plan, and a closed confirmation starts nothing", async () => {
    answers.workflows = { recipes: [wf("w1", { again: 2 })] };
    const sent = runsOf("w1", { wide: true, members: ["a", "b"] });
    await open();
    await press(runButton("w1")!);
    const dialog = host.document.body.querySelector("[data-run-confirm]")!;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute("aria-label")).toBe("Run all");
    await press(dialog.querySelector("[data-cancel-run]")!);
    expect(host.document.body.querySelector("[data-run-confirm]")).toBeNull();
    expect(sent).toEqual([{ plan: true }]);
  });

  it("re-read the three lists once per notification after a run, and the leading workflow's history with them", async () => {
    answers.workflows = { recipes: [wf("w1", { again: 2, changed: at(3) })] };
    answers["run:r1"] = { run: SETTLED };
    const sent = runsOf("w1");
    await open();
    expect(calls("/api/maps")).toHaveLength(1);
    expect(runsReads()).toHaveLength(1);
    await press(runButton("w1")!);
    expect(sent).toEqual([{ plan: true }, { members: ["a"] }]);
    // Adopting the run asks once; its settlement asks both ports at once,
    // and both share one re-read: three reads of each list in all.
    expect([calls("/api/maps").length, calls("/api/recipes?origin=workflow").length, calls("/api/tables").length]).toEqual([3, 3, 3]);
    expect(calls("/api/projects")).toHaveLength(1);
    expect(calls("/api/templates")).toHaveLength(1);
    // The lead's history at the start, after each re-read, and the
    // runner's own read once the run settled.
    expect(runsReads()).toHaveLength(4);
  });

  it("show the settlement, never an answer to a re-read begun before it, even one that lands last", async () => {
    const before = { recipes: [wf("w1", { again: 2, changed: at(3) })] };
    const after = { recipes: [wf("w1", { changed: at(3) })] };
    const early = { maps: held(), workflows: held(), tables: held(), runs: held() };
    answers.workflows = inTurn(before, early.workflows.answer, after);
    answers.maps = inTurn([], early.maps.answer, []);
    answers.tables = inTurn([], early.tables.answer, [table("t1", { imported: at(9) })]);
    answers["runs:w1"] = inTurn({ runs: [] }, early.runs.answer, { runs: [{ startedAt: at(9) }] });
    const poll = held();
    answers["run:r1"] = poll.answer;
    runsOf("w1");
    await open();
    expect(leadPlace().textContent).toContain("Never run");
    await press(runButton("w1")!);
    // Adopting the run began a re-read, still in flight.
    expect(calls("/api/recipes?origin=workflow")).toHaveLength(2);
    // The run settles: a re-read begun after it answers at once.
    poll.release({ run: SETTLED });
    await settle();
    // The earlier re-read's answers, from before the settlement, land last.
    early.workflows.release(before);
    early.maps.release([]);
    early.tables.release([]);
    early.runs.release({ runs: [] });
    await settle();
    expect(row("w1")).toBeNull();
    expect(recentNames()).toEqual(["table_t1"]);
    expect(leadPlace().textContent).not.toContain("Never run");
    expect(leadPlace().textContent).toContain("ran ");
    // One re-read after adopting the run, one after its settlement.
    expect(calls("/api/recipes?origin=workflow")).toHaveLength(3);
  });

  it("follow a run started here after its row leaves for the run in progress, and read the lists and the lead's history again once it settles", async () => {
    const before = { recipes: [wf("w1", { again: 2, changed: at(3) })] };
    // The read after the start finds the run under way: no longer one to
    // run again, so the row leaves.
    const during = { recipes: [{ ...wf("w1", { changed: at(3) }), summary: { nodes: 3, sources: 1, liveOutputs: 1, status: "in_progress", count: 1 } }] };
    const after = { recipes: [wf("w1", { changed: at(3) })] };
    answers.workflows = inTurn(before, during, after);
    answers.tables = inTurn([], [], [table("t1", { imported: at(9) })]);
    answers["runs:w1"] = inTurn({ runs: [] }, { runs: [] }, { runs: [{ startedAt: at(9) }] });
    const poll = held();
    answers["run:r1"] = poll.answer;
    runsOf("w1");
    await open();
    expect(leadPlace().textContent).toContain("Never run");
    await press(runButton("w1")!);
    // Adopting the run read the lists again: the run is under way, the row gone.
    expect(calls("/api/recipes?origin=workflow")).toHaveLength(2);
    expect(row("w1")).toBeNull();
    expect(container.querySelector("[data-attention]")).toBeNull();
    // Its runner stays to follow it, in an area that draws nothing, which
    // its stylesheet gives no room.
    expect(container.querySelector("[data-attention-area]")?.children).toEqual([]);
    expect(readFileSync("src/components/projects/ProjectHome.module.css", "utf8")).toMatch(/\.attention:empty\s*\{\s*display:\s*none;/);
    // The run settles: Home reads the three lists and the lead's history again.
    poll.release({ run: SETTLED });
    await settle();
    expect([calls("/api/maps").length, calls("/api/recipes?origin=workflow").length, calls("/api/tables").length]).toEqual([3, 3, 3]);
    expect(recentNames()).toEqual(["table_t1"]);
    expect(leadPlace().textContent).not.toContain("Never run");
    expect(leadPlace().textContent).toContain("ran ");
    // Settled and read again after it: the followed run is let go.
    expect(container.querySelector("[data-attention-area]")).toBeNull();
  });

  it("bring a followed run back as its row when reading it fails, its failure in Run's place, and Try again follows it on to the settlement's re-read", async () => {
    const before = { recipes: [wf("w1", { again: 2, changed: at(3) })] };
    const during = { recipes: [{ ...wf("w1", { changed: at(3) }), summary: { nodes: 3, sources: 1, liveOutputs: 1, status: "in_progress", count: 1 } }] };
    const after = { recipes: [wf("w1", { changed: at(3) })] };
    answers.maps = [map("m1", { changed: at(5) })];
    answers.workflows = inTurn(before, during, after);
    answers.tables = inTurn([], [], [table("t1", { imported: at(9) })]);
    // The first read of the run fails; the next answers it settled.
    answers["run:r1"] = inTurn(failing("The run couldn't be read."), { run: SETTLED });
    runsOf("w1");
    await open();
    await press(runButton("w1")!);
    // The row left for the run under way; the read of the run failed: the
    // row is back, named, the failure where Run stands, said once.
    expect(row("w1")).not.toBeNull();
    expect(row("w1")!.querySelector("b")?.textContent).toBe("Flow w1");
    expect(runButton("w1")).toBeNull();
    expect(alerts()).toEqual(["The run couldn't be read."]);
    expect(calls("/api/recipes?origin=workflow")).toHaveLength(2);
    // Try again follows the run on: it settles, and Home reads its lists again.
    await press(row("w1")!.querySelectorAll("button").find((b) => b.textContent === "Try again")!);
    expect([calls("/api/maps").length, calls("/api/recipes?origin=workflow").length, calls("/api/tables").length]).toEqual([3, 3, 3]);
    expect(recentNames()).toEqual(["table_t1", "Flow w1"]);
    expect(row("w1")).toBeNull();
    expect(alerts()).toEqual([]);
    expect(container.querySelector("[data-attention-area]")).toBeNull();
  });

  it("withhold Run on a shared row while the projects are read, then say their failure there, and Try again gives the editor's Run and takes the viewer's row away", async () => {
    answers.workflows = { recipes: [
      wf("w1", { again: 1, changed: at(2) }),
      wf("w2", { owner: BO, project: "p-edit", again: 1, changed: at(2) }),
      wf("w3", { owner: BO, project: "p-view", again: 1, changed: at(2) }),
    ] };
    const projects = held();
    answers.projects = projects.answer;
    await open();
    expect(runButton("w1")?.getAttribute("aria-label")).toBe("Run Flow w1");
    for (const id of ["w2", "w3"]) {
      expect(runButton(id)).toBeNull();
      expect(row(id)!.querySelector('[role="status"]')?.textContent).toBe("Reading your projects…");
      expect(row(id)!.querySelector("[data-owner-pill]")?.getAttribute("aria-label")).toBe("Shared by Bo Brandt");
    }
    // Failed: the read's note with Try again in each withheld Run's place,
    // still no Run; their own row keeps its Run throughout.
    projects.fail("The projects couldn't be read.");
    await settle();
    for (const id of ["w2", "w3"]) {
      expect(runButton(id)).toBeNull();
      expect(row(id)!.textContent).toContain("The projects couldn't be read.");
      expect(row(id)!.querySelectorAll("button").map((b) => b.textContent)).toEqual(["Try again"]);
    }
    expect(runButton("w1")?.getAttribute("aria-label")).toBe("Run Flow w1");
    answers.projects = [project("p-edit", "editor"), project("p-view", "viewer")];
    await press(row("w3")!.querySelectorAll("button").find((b) => b.textContent === "Try again")!);
    expect(calls("/api/projects")).toHaveLength(2);
    expect(runButton("w2")?.getAttribute("aria-label")).toBe("Run Flow w2");
    expect(row("w3")).toBeNull();
    expect(runButton("w1")?.getAttribute("aria-label")).toBe("Run Flow w1");
  });

  it("say the projects read's failure once: at Recent's head while Recent stands, the rows' notes silent", async () => {
    answers.maps = [map("m1", { changed: at(5) }), map("m2", { project: "p-edit", changed: at(4) })];
    answers.workflows = { recipes: [
      wf("w2", { owner: BO, project: "p-edit", again: 1, changed: at(2) }),
      wf("w3", { owner: BO, project: "p-view", again: 1, changed: at(2) }),
    ] };
    answers.projects = failing("The projects couldn't be read.");
    await open();
    expect(alerts()).toEqual(["The projects couldn't be read."]);
    expect(container.querySelector("[data-recent]")!.querySelector('[role="alert"]')).not.toBeNull();
    expect(row("w2")!.textContent).toContain("The projects couldn't be read.");
    expect(row("w3")!.textContent).toContain("The projects couldn't be read.");
  });

  it("say it on the first withheld row when no Recent stands to carry it", async () => {
    // Ada's one item is Bo's workflow she changed last: it leads, so Recent
    // has nothing left to list.
    answers.workflows = { recipes: [wf("w2", { owner: BO, by: ADA, project: "p-edit", again: 1, changed: at(2) })] };
    answers.projects = failing("The projects couldn't be read.");
    await open();
    expect(leadKind()).toBe("continue");
    expect(container.querySelector("[data-recent]")).toBeNull();
    expect(alerts()).toEqual(["The projects couldn't be read."]);
    expect(row("w2")!.querySelector('[role="alert"]')).not.toBeNull();
  });
});

describe("Recent", () => {
  /** Ten items across the three kinds, a day apart, newest first: the map
   * m10 on day 20 (Ada's own last change, so it leads) down to t1 on day
   * 11. Recent lists the eight after the lead, newest first. */
  function tenItems() {
    answers.maps = [map("m10", { changed: at(20) }), map("m7", { owner: BO, changed: at(17) }), map("m4", { changed: at(14), project: "p1" })];
    answers.workflows = { recipes: [wf("w9", { owner: BO, changed: at(19) }), wf("w6", { changed: at(16) }), wf("w3", { changed: at(13) })] };
    answers.tables = [
      table("t8", { imported: at(18) }), table("t5", { imported: at(15), projects: ["p1", "p2"] }),
      table("t2", { imported: at(12) }), table("t1", { imported: at(11) }),
    ];
    answers.projects = [project("p1", "owner"), project("p2", "editor")];
  }

  it("lists eight rows newest first under the instance's name, the lead left out, each the link to its item", async () => {
    instance.name = "Stadtwerke";
    tenItems();
    await open();
    expect(leadKind()).toBe("continue");
    const heading = container.querySelector("[data-recent]")!.querySelector("h2");
    expect(heading?.textContent).toBe("Recent in Stadtwerke");
    expect(recentNames()).toEqual([
      "Flow w9, Bo Brandt", "table_t8", "Map m7, Bo Brandt", "Flow w6", "table_t5", "Map m4", "Flow w3", "table_t2",
    ]);
    expect(recentRows().map((r) => r.getAttribute("role"))).toEqual(Array(8).fill("link"));
    // No Add or Move on Home: a project is a label on the row.
    expect(container.querySelector("[data-recent]")!.querySelectorAll("button")).toHaveLength(0);
    expect(metaOf("table_t5")!.querySelector("[data-recent-where]")?.textContent).toBe("in Project p1, Project p2");
    expect(metaOf("Map m4")!.querySelector("[data-recent-where]")?.textContent).toBe("in Project p1");
    expect(metaOf("Flow w6")!.querySelector("[data-recent-where]")?.textContent).toBe("not in a project");
    await press(recentRows()[0]);
    expect(nav.push).toHaveBeenLastCalledWith("/workflows/w9");
    await act(async () => {
      recentRows()[2].dispatchEvent(Object.assign(new HostEvent("keydown", { bubbles: true }), { key: "Enter" }));
    });
    expect(nav.push).toHaveBeenLastCalledWith("/maps/m7");
  });

  it("is headed Recent when the instance has no name, and is absent with nothing to list", async () => {
    answers.maps = [map("m1", { changed: at(3) }), map("m2", { changed: at(2) })];
    await open();
    expect(container.querySelector("[data-recent]")!.querySelector("h2")?.textContent).toBe("Recent");
    expect(recentNames()).toEqual(["Map m2"]);
    act(() => root.unmount());
    root = createRoot(container as unknown as Element);
    answers.maps = [map("m1")];
    await open();
    expect(container.querySelector("[data-recent]")).toBeNull();
    expect(headings()).not.toContain("Recent");
  });

  it("withholds a filed item's where line while the projects are read, says an unfiled one's, keeps owners, and after their failure puts the note with Try again at its head", async () => {
    tenItems();
    const projects = held();
    answers.projects = projects.answer;
    await open();
    expect(metaOf("Map m4")!.querySelector("[data-recent-where]")).toBeNull();
    expect(metaOf("Map m4")!.textContent).not.toContain("project");
    expect(metaOf("table_t5")!.querySelector("[data-recent-where]")).toBeNull();
    expect(metaOf("Flow w6")!.querySelector("[data-recent-where]")?.textContent).toBe("not in a project");
    expect(recentNames()).toContain("Map m7, Bo Brandt");
    projects.fail("The projects couldn't be read.");
    await settle();
    const head = container.querySelector("[data-recent-projects-failure]")!;
    expect(head.getAttribute("role")).toBe("alert");
    expect(head.textContent).toContain("The projects couldn't be read.");
    expect(metaOf("Map m4")!.querySelector("[data-recent-where]")).toBeNull();
    expect(recentNames()).toHaveLength(8);
    answers.projects = [project("p1", "owner")];
    await press(head.querySelectorAll("button").find((b) => b.textContent === "Try again")!);
    expect(container.querySelector("[data-recent-projects-failure]")).toBeNull();
    expect(metaOf("Map m4")!.querySelector("[data-recent-where]")?.textContent).toBe("in Project p1");
    // A project the person no longer reaches is said without a name.
    expect(metaOf("table_t5")!.querySelector("[data-recent-where]")?.textContent).toBe("in Project p1, a project you no longer reach");
  });

  it("says a kind that failed beside the kinds that answered, with Try again, announced where the lead does not already say it", async () => {
    answers.maps = [map("m1", { changed: at(5) }), map("m2", { changed: at(4) })];
    answers.tables = failing("The datasets couldn't be read.");
    await open();
    expect(recentNames()).toEqual(["Map m2"]);
    const note = container.querySelector('[data-recent-failure="tables"]')!;
    expect(note.getAttribute("role")).toBe("alert");
    answers.tables = [table("t1", { imported: at(3) })];
    await press(note.querySelectorAll("button").find((b) => b.textContent === "Try again")!);
    expect(recentNames()).toEqual(["Map m2", "table_t1"]);
    expect(container.querySelector("[data-recent-failure]")).toBeNull();
  });

  it("leaves the announcing to the lead's note when the workflows failed", async () => {
    answers.maps = [map("m1", { changed: at(5) })];
    answers.workflows = failing("The workflows couldn't be read.");
    await open();
    expect(leadKind()).toBe("failed");
    expect(recentNames()).toEqual(["Map m1"]);
    expect(container.querySelector('[data-recent-failure="workflows"]')?.getAttribute("role")).toBeNull();
    expect(alerts()).toEqual(["The workflows couldn't be read."]);
  });
});

describe("the leading workflow's run history", () => {
  it("shows the glyph with its title when the history cannot be read, and Try again under the card restores the time", async () => {
    answers.workflows = { recipes: [wf("w1", { changed: at(3) })] };
    answers["runs:w1"] = failing("No.");
    await open();
    expect(leadKind()).toBe("continue");
    expect(leadPlace().textContent).not.toContain("Never run");
    const chip = leadPlace().querySelectorAll("span").find((span) => span.textContent === "—")!;
    expect(chip.getAttribute("title")).toBe("The run history couldn't be read");
    const note = leadPlace().querySelector("[data-lead-history-failure]")!;
    expect(note.textContent).toContain("The run history couldn't be read.");
    answers["runs:w1"] = { runs: [{ startedAt: at(9) }] };
    await press(note.querySelectorAll("button").find((b) => b.textContent === "Try again")!);
    expect(runsReads()).toHaveLength(2);
    expect(leadPlace().querySelector("[data-lead-history-failure]")).toBeNull();
    expect(leadPlace().textContent).toContain("ran ");
  });
});

describe("the templates below", () => {
  /** A template list as the server answers it: the shipped three first,
   * then the catalogue's, the catalogue in `state`. */
  function listOf(ids: string[], state: TemplateList["catalogue"]["state"] = "not_read", reason: TemplateList["catalogue"]["reason"] = null): TemplateList {
    const shipped = new Map(TEMPLATES.templates.map((t) => [t.id, t]));
    return {
      templates: ids.map((id) => shipped.get(id) ?? card(id, `Catalogue ${id}`, { origin: "catalogue" })),
      catalogue: { state, host: null, folder: true, readAt: null, reason, status: null },
      downloads: { versions: 0, bytes: 0 },
    };
  }
  const refreshes = () => calls("/api/templates/refresh", "POST");
  /** The refresh the server is asked for, answering when the test says. */
  function refreshHeld() {
    const answer = held();
    posts = (url) => (url === "/api/templates/refresh" ? answer.answer() : Promise.resolve(Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 })));
    return answer;
  }
  const countLine = () => shelf()?.querySelector("[data-shelf-count]")?.textContent ?? null;
  const shelfLink = () => shelf()?.querySelector("[data-shelf-link]") ?? null;

  it("shows a person who reaches nothing the other shipped templates under What Dezfil can do, with the count and the link to all", async () => {
    await open();
    expect(headings()).toEqual(["Start with a template", "Or start your own", "What Dezfil can do"]);
    expect(shelfCards()).toEqual(["trees", "storms"]);
    expect(countLine()).toBe("3 templates on open data");
    expect(shelfLink()?.textContent).toBe("All templates");
    expect(shelfLink()?.getAttribute("href")).toBe("/templates");
    expect(container.querySelector("[data-recent]")).toBeNull();
  });

  it("opens a card's template from the card and hands its Make a copy the template's id", async () => {
    await open();
    const trees = shelf()!.querySelector('[data-template="trees"]')!;
    expect(trees.querySelectorAll("[aria-label]").map((e) => e.getAttribute("aria-label"))).toEqual([
      "Open Street trees", "Make a copy of Street trees",
    ]);
    await press(trees.querySelector('[role="link"]')!);
    expect(nav.push).toHaveBeenLastCalledWith("/templates/trees");
    await press(trees.querySelectorAll("button").find((b) => b.getAttribute("aria-label") === "Make a copy of Street trees")!);
    expect(hosted.copying.at(-1)).toBe("trees");
  });

  it("steps back to From the templates, the link counting them all, once the person has work of their own", async () => {
    answers.maps = [map("m1")];
    await open();
    expect(leadKind()).toBe("continue");
    expect(headings()).toEqual(["Continue", "Start", "From the templates"]);
    expect(shelfCards()).toEqual(["harbour", "trees", "storms"]);
    expect(countLine()).toBeNull();
    expect(shelfLink()?.textContent).toBe("All 3 templates");
  });

  it("stands while the lead is undecided, four from the top with none left out, then draws without the template that leads", async () => {
    const workflows = held();
    answers.workflows = workflows.answer;
    await open();
    expect(leadKind()).toBe("pending");
    expect(shelfCards()).toEqual(["harbour", "trees", "storms"]);
    expect(shelf()!.querySelector("h2")?.textContent).toBe("From the templates");
    expect(shelfLink()?.textContent).toBe("All 3 templates");
    workflows.release({ recipes: [] });
    await settle();
    expect(leadKind()).toBe("template");
    expect(shelfCards()).toEqual(["trees", "storms"]);
    expect(shelf()!.querySelector("h2")?.textContent).toBe("What Dezfil can do");
  });

  it("is absent with no template beyond the lead", async () => {
    answers.templates = { ...TEMPLATES, templates: [TEMPLATES.templates[0]] };
    await open();
    expect(leadKind()).toBe("template");
    expect(container.querySelector("[data-shelf]")).toBeNull();
    expect(headings()).toEqual(["Start with a template", "Or start your own"]);
  });

  it("says a failed template list with Try again, which brings the template lead and the shelf", async () => {
    answers.templates = failing("The templates couldn't be read.");
    await open();
    const place = container.querySelector('[data-shelf="failed"]')!;
    expect(place.querySelector('[role="alert"]')?.textContent).toContain("The templates couldn't be read.");
    answers.templates = TEMPLATES;
    await press(place.querySelectorAll("button").find((b) => b.textContent === "Try again")!);
    expect(leadKind()).toBe("template");
    expect(shelfCards()).toEqual(["trees", "storms"]);
  });

  it.each([
    ["unchanged", ["harbour", "trees", "storms", "c1", "c2"], ["trees", "storms", "c1", "c2"], "5 templates on open data"],
    ["smaller", ["harbour", "trees", "storms"], ["trees", "storms"], "3 templates on open data"],
    ["larger", ["harbour", "trees", "storms", "c1", "c2", "c3", "c4", "c5", "c6", "c7"], ["trees", "storms", "c1", "c2", "c3", "c4", "c5", "c6"], "10 templates on open data"],
  ])("draws before the catalogue answers, asks the refresh once, and redraws on its %s answer with the shipped lead unmoved", async (_kind, ids, cards, count) => {
    answers.templates = listOf(["harbour", "trees", "storms", "c1", "c2"]);
    const refresh = refreshHeld();
    await open();
    expect(shelfCards()).toEqual(["trees", "storms", "c1", "c2"]);
    expect(countLine()).toBe("5 templates on open data");
    expect(refreshes()).toHaveLength(1);
    refresh.release(listOf(ids, "listed"));
    await settle();
    expect(field("title")).toBe("Harbour depths");
    expect(shelfCards()).toEqual(cards);
    expect(countLine()).toBe(count);
    expect(refreshes()).toHaveLength(1);
    expect(calls("/api/templates")).toHaveLength(1);
  });

  it("takes the template lead from the refresh's first listing answer when the list had none", async () => {
    answers.templates = listOf([]);
    const refresh = refreshHeld();
    await open();
    expect(leadKind()).toBeNull();
    expect(start().getAttribute("data-start-form")).toBe("row");
    expect(container.querySelector("[data-shelf]")).toBeNull();
    refresh.release(listOf(["c1", "c2"], "listed"));
    await settle();
    expect(leadKind()).toBe("template");
    expect(field("title")).toBe("Catalogue c1");
    expect(shelfCards()).toEqual(["c2"]);
    expect(countLine()).toBe("2 templates on open data");
  });

  it("keeps what the list said, and says nothing about the catalogue, when the refresh is refused", async () => {
    answers.templates = listOf(["harbour", "trees", "storms"]);
    const refresh = refreshHeld();
    await open();
    refresh.fail("The template catalogue could not be read.");
    await settle();
    expect(shelfCards()).toEqual(["trees", "storms"]);
    expect(alerts()).toEqual([]);
  });

  it.each([
    ["the catalogue is off", "off", null],
    ["its saved address cannot be read", "refused", "service_address_unreadable"],
  ] as const)("sends no refresh while %s", async (_why, state, reason) => {
    answers.templates = listOf(["harbour", "trees", "storms"], state, reason);
    refreshHeld();
    await open();
    expect(shelfCards()).toEqual(["trees", "storms"]);
    expect(refreshes()).toEqual([]);
  });

  it("asks again when a failed list is read again", async () => {
    answers.templates = failing("The templates couldn't be read.");
    const refresh = refreshHeld();
    await open();
    expect(refreshes()).toEqual([]);
    answers.templates = listOf(["harbour", "trees", "storms"]);
    await press(container.querySelector('[data-shelf="failed"]')!.querySelectorAll("button").find((b) => b.textContent === "Try again")!);
    expect(refreshes()).toHaveLength(1);
    refresh.release(listOf(["harbour", "trees", "storms", "c1"], "listed"));
    await settle();
    expect(shelfCards()).toEqual(["trees", "storms", "c1"]);
  });
});

/* ---- what the screen reader hears ---- */

/** The page's outline as the screen reader walks it, in document order:
 * each heading with its level, each link and button by its name, each
 * named mark, each live line; nothing under an aria-hidden subtree. A
 * button's content is its name, so the walk does not enter it. */
function outline(): string[] {
  const out: string[] = [];
  const nameOf = (e: HostElement) => e.getAttribute("aria-label") ?? e.textContent.trim();
  const walk = (e: HostElement) => {
    if (e.getAttribute("aria-hidden") === "true") return;
    const tag = e.tagName.toLowerCase();
    const role = e.getAttribute("role");
    if (/^h[1-6]$/.test(tag)) {
      out.push(`${tag} ${e.textContent}`);
      return;
    }
    if (tag === "button") {
      out.push(`button ${nameOf(e)}`);
      return;
    }
    if (role === "link" || tag === "a") out.push(`link ${nameOf(e)}`);
    else if (role === "img" && e.getAttribute("aria-label")) out.push(`img ${e.getAttribute("aria-label")}`);
    else if (role === "status") out.push(`status ${e.textContent.trim()}`);
    else if (role === "alert") out.push(`alert ${e.querySelector("p")?.textContent ?? ""}`);
    for (const child of e.children) walk(child);
  };
  walk(container);
  return out;
}

/** Each of Home's sections holds a heading or the line that stands for
 * its content meanwhile: none is an empty region. */
function emptySections(): number {
  return container
    .querySelectorAll("section")
    .filter((s) => s.querySelector("h2") === null && s.querySelector('[role="status"]') === null && s.querySelector('[role="alert"]') === null)
    .length;
}

const START = ["h2 Start", "button New map", "button Add data", "button New workflow", "link Open SQL"];
/** The lead names the template as a link, then its Open and Make a copy. */
const leadCard = (title: string) => [`link Open ${title}`, `button Open ${title}`, `button Make a copy of ${title}`];
/** A shelf card is its link and its Make a copy: the link is the way in. */
const templateCard = (title: string) => [`link Open ${title}`, `button Make a copy of ${title}`];
/** The line at Home's foot crediting the basemaps under its map pictures. */
const PICTURE_CREDIT = ["link © OpenMapTiles", "link © OpenStreetMap"];
const FIVE = (): TemplateList => ({
  ...TEMPLATES,
  templates: [...TEMPLATES.templates, card("ferries", "Ferry lines"), card("parks", "Park access")],
});

describe("the tree Home gives the screen reader", () => {
  it("in the fresh situation: the welcome, the template lead, Start, the templates below, and no Recent", async () => {
    await open();
    expect(outline()).toEqual([
      "h1 Welcome, Ada",
      "h2 Start with a template",
      ...leadCard("Harbour depths"),
      "h2 Or start your own", ...START.slice(1),
      "h2 What Dezfil can do",
      "link All templates",
      ...templateCard("Street trees"),
      ...templateCard("Storm tracks"),
    ]);
    expect(emptySections()).toBe(0);
    expect(container.querySelector("[data-recent]")).toBeNull();
  });

  it("in the member's situation: Continue wearing its owner, Start, their Run, Recent under the instance's name, the next four templates", async () => {
    instance.name = "Stadtwerke";
    answers.maps = [map("m1", { changed: at(2) })];
    answers.workflows = { recipes: [
      wf("w2", { owner: BO, by: ADA, project: "p1", changed: at(5) }),
      wf("w3", { owner: BO, project: "p1", again: 2, changed: at(3) }),
    ] };
    answers.tables = [table("t1", { imported: at(4) })];
    answers.projects = [project("p1", "editor")];
    answers.templates = FIVE();
    await open();
    expect(outline()).toEqual([
      "h1 Welcome back, Ada",
      "h2 Continue",
      "link Open Flow w2",
      "img Shared by Bo Brandt",
      ...START,
      "img Shared by Bo Brandt",
      "button Run Flow w3",
      "h2 Recent in Stadtwerke",
      "link table_t1",
      "link Flow w3, Bo Brandt",
      "img Shared by Bo Brandt",
      "link Map m1",
      "h2 From the templates",
      "link All 5 templates",
      ...templateCard("Harbour depths"),
      ...templateCard("Street trees"),
      ...templateCard("Storm tracks"),
      ...templateCard("Ferry lines"),
      ...PICTURE_CREDIT,
    ]);
    expect(emptySections()).toBe(0);
  });

  it("in the newcomer's situation: the template lead, Start, the shared work in Recent wearing its owners, four templates", async () => {
    answers.maps = [map("m1", { owner: BO, project: "p1", changed: at(3) })];
    answers.workflows = { recipes: [wf("w1", { owner: BO, project: "p1", changed: at(2) })] };
    answers.projects = [project("p1", "viewer")];
    answers.templates = FIVE();
    await open();
    expect(outline()).toEqual([
      "h1 Welcome, Ada",
      "h2 Start with a template",
      ...leadCard("Harbour depths"),
      "h2 Or start your own", ...START.slice(1),
      "h2 Recent",
      "link Map m1, Bo Brandt",
      "img Shared by Bo Brandt",
      "link Flow w1, Bo Brandt",
      "img Shared by Bo Brandt",
      "h2 From the templates",
      "link All 5 templates",
      ...templateCard("Street trees"),
      ...templateCard("Storm tracks"),
      ...templateCard("Ferry lines"),
      ...templateCard("Park access"),
      ...PICTURE_CREDIT,
    ]);
    expect(emptySections()).toBe(0);
  });

  it("with nothing to lead: the welcome over Start alone, no other heading", async () => {
    answers.templates = { ...TEMPLATES, templates: [] };
    await open();
    expect(outline()).toEqual(["h1 Welcome, Ada", ...START]);
    expect(container.querySelectorAll("section")).toHaveLength(1);
  });

  it("while the lead is worked out, and after its read failed: no heading over the lead, the line that stands for it, the templates below standing", async () => {
    const workflows = held();
    answers.workflows = workflows.answer;
    await open();
    expect(outline()).toEqual([
      "h1 Welcome, Ada",
      "status Loading…",
      ...START,
      "status Loading recent items…",
      // The templates below stand as soon as their list answers.
      "h2 From the templates",
      "link All 3 templates",
      ...templateCard("Harbour depths"),
      ...templateCard("Street trees"),
      ...templateCard("Storm tracks"),
    ]);
    expect(emptySections()).toBe(0);
    workflows.fail();
    await settle();
    expect(outline()).toEqual([
      "h1 Welcome, Ada",
      "alert The workflows couldn't be read.",
      "button Try again",
      ...START,
      // Recent cannot say there is nothing to list: the workflows did not
      // answer. Its note is silent, the lead's announces.
      "h2 Recent",
      "button Try again",
      // Nor can the templates below say the person reaches nothing.
      "h2 From the templates",
      "link All 3 templates",
      ...templateCard("Harbour depths"),
      ...templateCard("Street trees"),
      ...templateCard("Storm tracks"),
    ]);
    expect(emptySections()).toBe(0);
  });

  it("with the templates read failed: their note and Try again, no heading for them", async () => {
    answers.maps = [map("m1")];
    answers.templates = failing("The templates couldn't be read.");
    await open();
    expect(outline()).toEqual([
      "h1 Welcome back, Ada",
      "h2 Continue",
      "link Open Map m1",
      ...START,
      "alert The templates couldn't be read.",
      "button Try again",
      ...PICTURE_CREDIT,
    ]);
    expect(emptySections()).toBe(0);
  });
});

/* ---- each part's failure ---- */

describe("a read that fails", () => {
  /** Ada's own map, workflow and dataset, and the three shipped
   * templates: every part has something to draw. */
  function everything() {
    answers.maps = [map("m1", { changed: at(5) })];
    answers.workflows = { recipes: [wf("w1", { changed: at(3) })] };
    answers.tables = [table("t1", { imported: at(4) })];
  }
  const noteFor = (message: string) =>
    container.querySelectorAll("[data-tone]").find((n) => n.querySelector("p")?.textContent === message) ?? null;

  it.each([
    // The maps and the workflows decide the lead: their failure stands in
    // its place, and the templates below take the first four.
    // With no lead, Recent leaves nothing out.
    ["maps", "The maps couldn't be read.", "[data-lead]", ["table_t1", "Flow w1"], ["harbour", "trees", "storms"]],
    ["workflows", "The workflows couldn't be read.", "[data-lead]", ["Map m1", "table_t1"], ["harbour", "trees", "storms"]],
    // The datasets and the templates fail in their own part alone.
    ["tables", "The datasets couldn't be read.", "[data-recent]", ["Flow w1"], ["harbour", "trees", "storms"]],
    ["templates", "The templates couldn't be read.", "[data-shelf]", ["table_t1", "Flow w1"], []],
  ] as const)("says the %s read's failure in its part with Try again, draws the rest, and Try again restores it", async (read, message, part, recent, cards) => {
    everything();
    const answered = answers[read];
    answers[read] = failing(message);
    await open();
    const note = noteFor(message)!;
    expect(note).not.toBeNull();
    expect(container.querySelector(part)!.contains(note)).toBe(true);
    // The rest draws: Start, what Recent can list, the templates below.
    expect(startActions()).toEqual(["New map", "Add data", "New workflow", "Open SQL"]);
    expect(recentRows().map((r) => r.querySelector("[data-recent-name]")?.textContent)).toEqual(recent);
    expect(shelfCards()).toEqual(cards);
    answers[read] = answered;
    await press(note.querySelectorAll("button").find((b) => b.textContent === "Try again")!);
    expect(noteFor(message)).toBeNull();
    expect(leadKind()).toBe("continue");
    expect(named("Open Map m1")).toHaveLength(1);
    expect(recentRows().map((r) => r.querySelector("[data-recent-name]")?.textContent)).toEqual(["table_t1", "Flow w1"]);
    expect(shelfCards()).toEqual(["harbour", "trees", "storms"]);
    expect(container.querySelector("[data-recent-failure]")).toBeNull();
  });
});

/* ---- the lead's place while it waits ---- */

describe("the lead's place while it is worked out", () => {
  it("holds the pending line, then the failure note, inside the place that keeps the card's height", async () => {
    const workflows = held();
    answers.workflows = workflows.answer;
    await open();
    const hold = () => leadPlace().querySelector("[data-lead-hold]");
    expect(hold()?.querySelector('[role="status"]')).not.toBeNull();
    workflows.fail();
    await settle();
    expect(hold()?.querySelector('[role="alert"]')).not.toBeNull();
    answers.workflows = { recipes: [] };
    await press(hold()!.querySelectorAll("button").find((b) => b.textContent === "Try again")!);
    expect(leadKind()).toBe("template");
    expect(hold()).toBeNull();
  });
});

/* ---- a picture that does not load ---- */

describe("a picture that does not load", () => {
  /** The chart-paper placeholder every picture stands on. */
  const placeholders = (scope: HostElement) => scope.querySelectorAll("svg").filter((svg) => svg.getAttribute("viewBox") === "0 0 320 190");
  async function failToLoad(img: HostElement) {
    await act(async () => { img.dispatchEvent(new HostEvent("error")); });
  }

  it("leaves the placeholder on the template lead and on a template below", async () => {
    await open();
    for (const scope of [leadPlace(), shelf()!.querySelector('[data-template="trees"]')!]) {
      const img = scope.querySelector("img")!;
      expect(img).not.toBeNull();
      expect(placeholders(scope)).toHaveLength(1);
      await failToLoad(img);
      expect(scope.querySelector("img")).toBeNull();
      expect(placeholders(scope)).toHaveLength(1);
    }
  });

  it("leaves the placeholder on Continue's picture and on a recent row's", async () => {
    answers.maps = [map("m1", { changed: at(5) }), map("m2", { changed: at(4) })];
    await open();
    const row = recentRows()[0];
    for (const scope of [leadPlace(), row]) {
      const img = scope.querySelector("img")!;
      expect(img.getAttribute("src")).toContain("/api/maps/");
      await failToLoad(img);
      expect(scope.querySelector("img")).toBeNull();
      expect(placeholders(scope)).toHaveLength(1);
    }
  });
});

/* ---- a picture that is still to come ---- */

describe("Home while a map it shows waits for its picture", () => {
  const pass = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); });
  afterEach(() => { vi.useRealTimers(); });
  const waiting = (m: MapOverview) => ({ ...m, pictureState: "waiting", pictureVersion: null, hasThumbnail: false }) as MapOverview;

  it("asks the maps listing every five seconds until none waits, and Continue shows the new picture with no reload", async () => {
    answers.maps = [waiting(map("m1", { changed: at(5) })), map("m2", { changed: at(4) })];
    await act(async () => root.render(<SignedIn account={ADA}><HomeScreen pictureBasemaps={BUILT_IN_PICTURE_BASEMAPS} /></SignedIn>));
    for (let i = 0; i < 6; i += 1) await pass(0);
    expect(calls("/api/maps")).toHaveLength(1);
    expect(leadPlace().querySelector("img")).toBeNull();
    await pass(5_000);
    expect(calls("/api/maps")).toHaveLength(2);
    answers.maps = [map("m1", { changed: at(5) }), map("m2", { changed: at(4) })];
    await pass(5_000);
    expect(calls("/api/maps")).toHaveLength(3);
    expect(leadPlace().querySelector("img")?.getAttribute("src")).toBe("/api/maps/m1/thumbnail?v=server-m1&theme=light");
    await pass(60_000);
    expect(calls("/api/maps")).toHaveLength(3);
  });

  it("asks nothing for a waiting map Home does not show", async () => {
    // More maps than the lead and Recent hold; the oldest one waits.
    answers.maps = [
      ...Array.from({ length: 10 }, (_, i) => map(`m${i}`, { changed: at(20 - i) })),
      waiting(map("old", { changed: at(1) })),
    ];
    await act(async () => root.render(<SignedIn account={ADA}><HomeScreen pictureBasemaps={BUILT_IN_PICTURE_BASEMAPS} /></SignedIn>));
    for (let i = 0; i < 6; i += 1) await pass(0);
    expect(container.querySelector("[data-home]")!.textContent).toContain("Map m1");
    expect(container.querySelector("[data-home]")!.textContent).not.toContain("Map old");
    await pass(60_000);
    expect(calls("/api/maps")).toHaveLength(1);
  });
});

/* ---- the line for the pictures ---- */

describe("the line crediting Home's map pictures", () => {
  const SATELLITE = { key: "satellite" as const, label: "Satellite", url: "/api/basemaps/satellite", kind: "imagery" as const, attribution: [{ label: "© Imagery Provider" }] };
  const pictures = {
    basemaps: [
      { key: "dark" as const, label: "Dark", url: "https://tiles.openfreemap.org/styles/dark", kind: "vector" as const, attribution: [{ label: "© OpenMapTiles", href: "https://openmaptiles.org" }, { label: "© OpenStreetMap", href: "https://www.openstreetmap.org/copyright" }] },
      SATELLITE,
    ],
    defaultUrl: "https://tiles.openfreemap.org/styles/dark", overrideUrl: null, overrideAttribution: [],
  };
  const on = (m: MapOverview, basemap: string | null, hasThumbnail = true) => ({ ...m, basemap, customBasemap: null, hasThumbnail }) as MapOverview;
  const credits = () => container.querySelectorAll("[data-picture-credit]");
  async function openWithPictures() {
    await act(async () => root.render(<SignedIn account={ADA}><HomeScreen pictureBasemaps={pictures} /></SignedIn>));
    await settle();
  }

  it("stands at Home's foot and names the basemaps under the lead's picture and Recent's, each once", async () => {
    answers.maps = [on(map("m1", { changed: at(5) }), null), on(map("m2", { changed: at(4) }), "satellite"), on(map("m3", { changed: at(3) }), "dark")];
    await openWithPictures();
    expect(credits()).toHaveLength(1);
    const [line] = credits();
    const home = container.querySelector("[data-home]")!;
    expect(line.parentElement).toBe(home);
    expect(home.childNodes.at(-1)).toBe(line);
    expect(line.textContent).toBe("Map previews:© OpenMapTiles·© OpenStreetMap·© Imagery Provider");
    expect(line.querySelectorAll("a").map((a) => a.getAttribute("href")))
      .toEqual(["https://openmaptiles.org", "https://www.openstreetmap.org/copyright"]);
  });

  it("names only what a picture was drawn on: a map on chart paper credits nothing", async () => {
    answers.maps = [on(map("m1", { changed: at(5) }), "dark"), on(map("m2", { changed: at(4) }), "satellite", false)];
    await openWithPictures();
    expect(credits()[0].textContent).toBe("Map previews:© OpenMapTiles·© OpenStreetMap");
  });

  it("carries no line when no map picture is on the page, the templates' own credits standing alone", async () => {
    await openWithPictures();
    expect(leadKind()).toBe("template");
    expect(shelfCards().length).toBeGreaterThan(0);
    expect(credits()).toHaveLength(0);
    answers.maps = [on(map("m1", { changed: at(5) }), null, false)];
    act(() => root.unmount());
    root = createRoot(container as unknown as Element);
    await openWithPictures();
    expect(credits()).toHaveLength(0);
  });

  it("carries the administrators' line about a missing renderer at Home's foot, under the credit, only when the page hands it", async () => {
    const notices = () => container.querySelectorAll("[data-renderer-notice]");
    answers.maps = [on(map("m1", { changed: at(5) }), null)];
    await openWithPictures();
    expect(notices()).toHaveLength(0);
    act(() => root.unmount());
    root = createRoot(container as unknown as Element);
    await act(async () => root.render(<SignedIn account={ADA}><HomeScreen pictureBasemaps={pictures} rendererNotice /></SignedIn>));
    await settle();
    const home = container.querySelector("[data-home]")!;
    expect(notices()).toHaveLength(1);
    expect(notices()[0].parentElement).toBe(home);
    expect(home.childNodes.at(-1)).toBe(notices()[0]);
    expect(home.childNodes.at(-2)).toBe(credits()[0]);
    expect(notices()[0].textContent).toBe("No map pictures: this instance has no renderer. Settings · System says how to set one.");
  });
});
