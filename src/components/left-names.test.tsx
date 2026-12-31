import { act, type ReactNode } from "react";
import { setImmediate } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUILT_IN_PICTURE_BASEMAPS } from "@/lib/test-support/basemaps";
import LISTED from "@/text-fields.json";
import { ProjectHomeScreen } from "./projects/ProjectHomeScreen";
import { ProjectsScreen } from "./ProjectsScreen";
import { LimitsTab } from "./settings/LimitsTab";
import { instanceReadFixture } from "./settings/read-fixture";
import { SignedIn } from "./sharing/signed-in";
import { HostElement } from "./testing/dom-host";
import { mountForm } from "./testing/field-host";
import { WorkflowScreen } from "./WorkflowScreen";
import { wire, type Wire } from "./workflow-canvas/fetch-wire";
import { readWorkflowPage, type PageRead } from "./workflow-canvas/workflow-read";

/**
 * Escape in the fields outside the builder that are saved as they are left:
 * the names of a project and a workflow, a project's note, a number in
 * Settings. Each goes back to what it sent last, also while that is on its
 * way, and to what was accepted last where the server refused it. The
 * builder's own fields are walked in builder/left-fields.test.tsx.
 */
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/here", useRouter: () => router }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("./workflow-canvas/workflow-read", async (original) => ({ ...await original<typeof import("./workflow-canvas/workflow-read")>(), readWorkflowPage: vi.fn() }));
vi.mock("./AddDataDialog", () => ({ AddDataDialog: () => null }));
vi.mock("./use-upload-queue", () => ({ useUploadQueue: () => ({}) }));
vi.mock("./workflow-canvas/WorkflowAssistantHost", () => ({ useWorkflowAssistant: () => ({ open: false, band: "two" }), WorkflowAssistantDoor: () => null }));
vi.mock("./builder/drawer/use-operations", () => ({ useOperations: () => ({ operations: [] }) }));
vi.mock("./sharing/use-project-people", async (original) => ({ ...await original<typeof import("./sharing/use-project-people")>(), useProjectPeople: () => new Map() }));
vi.mock("./use-view-prefs", async (original) => ({
  ...await original<typeof import("./use-view-prefs")>(),
  useViewPrefs: () => ({ view: "grid", sort: "updated", settled: true, setView: vi.fn(), setSort: vi.fn() }),
}));
vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light" }) }));

const bo = { name: "Bo Lindqvist", sqlName: "bo" };
const project = { id: "p", name: "Start", note: "Start", createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-02T00:00:00Z",
  mapCount: 0, publishedMapCount: 0, recipeCount: 0, tableCount: 0, sizeBytes: 0, sizeComplete: true, role: "owner", owner: bo };
const workflow = { recipe: { id: "w", name: "Start", editRevision: "r1", projectId: null, origin: "workflow", createdAt: "now", updatedAt: "now",
  summary: { nodes: 0, sources: 0, liveOutputs: 0, status: "never_run", count: 0 }, steps: [] },
  layout: { steps: {}, sources: {}, notes: [], updatedAt: null, editRevision: "r1" }, tables: [], operations: [] } as unknown as PageRead;

let page: ReturnType<typeof mountForm>, w: Wire;
beforeEach(() => {
  page = mountForm();
  // Nothing is laid out here; the message under a long name asks where its field is.
  Object.assign(HostElement.prototype, { getBoundingClientRect: () => ({ left: 0, bottom: 0 }) });
  w = wire();
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    if ((init?.method ?? "GET") !== "GET") return w.fetch(input, init);
    const path = String(input);
    return Promise.resolve(path === "/api/instance/settings" ? Response.json(instanceReadFixture({}, {}))
      : path === "/api/projects/p" ? Response.json(project) : path === "/api/projects" ? Response.json([project])
        : path.startsWith("/api/recipes") ? Response.json({ recipes: [], runs: [] }) : /^\/api\/(maps|tables)/.test(path) ? Response.json([]) : Response.json({}, { status: 404 }));
  });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  for (const id of ["header-crumb-slot", "header-actions-left", "header-actions-right"]) {
    const slot = page.document.createElement("div");
    slot.setAttribute("id", id);
    page.document.body.appendChild(slot);
  }
  Object.assign(window, { setTimeout, clearTimeout, location: { origin: "http://instance.test", pathname: "/here", search: "", hash: "", href: "http://instance.test/here" }, history: { state: null, pushState() {} } });
  vi.mocked(readWorkflowPage).mockResolvedValue(workflow);
});
afterEach(() => {
  page.unmount();
  Reflect.deleteProperty(HostElement.prototype, "getBoundingClientRect");
  vi.unstubAllGlobals();
});
const turn = (work: () => unknown = () => {}) => act(async () => { await work(); await setImmediate(); });
const named = (label: string) => page.all("input").find((each) => each.getAttribute("aria-label") === label);
const says = (selector: string) => page.all(selector).map((each) => each.textContent);

/** A field outside the builder that is saved as it is left. */
interface Left {
  /** The component that draws it, as text-fields.json names it. */
  by: string;
  what: string;
  screen: ReactNode;
  field: () => HostElement | undefined;
  /** What opens it, where it is edited in its place. */
  door?: () => HostElement;
  /** What stands in its place now. */
  reads: () => string | undefined;
  sentAs: string;
  texts?: readonly [stored: string, first: string, second: string];
}
const home = <SignedIn account={bo}><ProjectHomeScreen pictureBasemaps={BUILT_IN_PICTURE_BASEMAPS} id="p" files /></SignedIn>;
const crumb = () => page.document.getElementById("header-crumb-slot")!;
const inCrumb = (label: string) => ({
  field: () => named(label), door: () => crumb().querySelector("button")!, reads: () => crumb().querySelector("button")?.textContent,
});
const limit = () => page.all("input").find((each) => each.getAttribute("type") === "number");
const NAME = "PlaceName.tsx :: PlaceName";
const FIELDS: readonly Left[] = [
  { by: NAME, what: "the name of a workflow", screen: <WorkflowScreen id="w" />, ...inCrumb("Workflow name"), sentAs: "name" },
  { by: NAME, what: "the name of a project in its path", screen: home, ...inCrumb("Project name"), sentAs: "name" },
  { by: NAME, what: "the note of a project", screen: home, field: () => named("Project note"), door: () => page.button("Edit"),
    reads: () => page.button("Edit").parentNode!.childNodes[0].textContent, sentAs: "note" },
  { by: NAME, what: "the name of a project on its card", screen: <SignedIn account={bo}><ProjectsScreen /></SignedIn>, field: () => named("Project name"),
    door: () => page.all("button").find((each) => each.getAttribute("aria-label")?.startsWith("Rename "))!,
    reads: () => says('[role="link"]').find((text) => /Start|Alpha|Beta/.test(text))?.match(/Start|Alpha|Beta/)?.[0], sentAs: "name" },
  { by: "settings/SettingRows.tsx :: NumberField", what: "a number in Settings", screen: <LimitsTab />, field: limit, reads: () => limit()?.value, sentAs: "", texts: ["", "7", "9"] },
];

describe.each(FIELDS)("Escape in $what", ({ screen, field, door, reads, sentAs, texts }) => {
  const calls = () => w.pending("PATCH", /./);
  const typeInto = async (text: string) => {
    if (door) await page.press(door());
    await page.typeIn(field()!, text);
  };
  const leaveIt = async () => { const at = field(); if (at) await page.leave(at, page.document.body); await turn(); };
  let stored: string, first: string, second: string;
  beforeEach(async () => {
    await turn(() => page.render(screen));
    await page.settle();
    [stored, first, second] = texts ?? ["Start", "Alpha", "Beta"];
    if (texts) stored = reads()!;
    expect(reads()).toBe(stored);
    await typeInto(first);
    await leaveIt();
    expect(calls()).toHaveLength(1);
  });
  const escape = async () => { expect(await page.pressKey("Escape"), "the key went on to what is around the field").toBe(true); await turn(); };

  it("goes back to what it sent last, though the server has not answered yet", async () => {
    await typeInto(second);
    await escape();
    expect(reads()).toBe(first);
    await leaveIt();
    expect(calls()).toHaveLength(1);
    const key = field()?.getAttribute("data-unit-key");
    await turn(() => calls()[0].ok(key ? instanceReadFixture({ [key]: { value: Number(first), source: "stored" } }) : { ...project, ...workflow.recipe, ...calls()[0].body as object, editRevision: "r2" }));
    await page.settle();
    if (!door) { field()!.focus(); await leaveIt(); }
    expect([reads(), calls().length]).toEqual([first, 0]);
  });

  it("goes back to what was accepted last where the server refused what it sent, also where that is said during the typing", async () => {
    await typeInto(second);
    await turn(() => calls()[0].refuse(400, "invalid_request", "Not this one."));
    expect(field()!.value).toBe(second);
    await escape();
    expect(reads()).toBe(stored);
    await leaveIt();
    expect([reads(), calls().length], "which is stored already").toEqual([stored, 0]);
  });

  it.runIf(sentAs !== "")("sends the older text where that is typed over one on its way", async () => {
    await typeInto(stored);
    await leaveIt();
    const said = () => w.calls.filter((call) => call.method === "PATCH").map((call) => (call.body as Record<string, unknown>)[sentAs]);
    // A workflow's saves go out one after the other.
    if (said().length === 1) await turn(() => calls()[0].ok({ ...workflow.recipe, name: first, editRevision: "r2" }));
    expect(said()).toEqual([first, stored]);
  });
});

it("walks every field outside the builder that is saved as it is left", () => {
  const listed = LISTED.filter(({ id, kept }) => kept === "left" && !/components\/(builder|map)\//.test(id)).map(({ id }) => id.replace("src/components/", ""));
  // A tag joins a list and is not saved; the text of a note stays on Escape.
  const others = ["OsmPane.tsx :: OsmPane #2", "workflow-canvas/NoteNode.tsx :: NoteEditor"];
  expect([...new Set(FIELDS.map(({ by }) => by)), ...others].sort()).toEqual(listed.sort());
});
