import { act, useContext, useEffect, type ComponentProps, type ReactNode } from "react";
import { setImmediate } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { savesOpen } from "./auth/open-saves";
import { watchStepsAway, type StepsAway } from "./auth/steps-away";
import { DocumentEditorContext, type DocumentEditorPort } from "./document-editor-context";
import { ProjectsScreen } from "./ProjectsScreen";
import type { ProjectsWorld } from "./projects/read";
import { LimitsTab } from "./settings/LimitsTab";
import { instanceReadFixture } from "./settings/read-fixture";
import { SignedIn } from "./sharing/signed-in";
import { HostElement, HostEvent } from "./testing/dom-host";
import { mountForm } from "./testing/field-host";
import { WorkflowScreen } from "./WorkflowScreen";
import { wire, type Wire } from "./workflow-canvas/fetch-wire";
import type { WorkflowCanvas } from "./workflow-canvas/WorkflowCanvas";
import { readWorkflowPage, type PageRead } from "./workflow-canvas/workflow-read";

/**
 * The browser's Back, and a reload, on the pages where a name or a number is
 * saved as its field is left: each page is mounted whole and answers for
 * itself what it still has to save. The step is the browser's: it has moved by
 * the time the page hears of it.
 */

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/workflows/w", useRouter: () => router }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => <a href={href} {...rest}>{children}</a> }));
const probe = vi.hoisted(() => ({ canvas: null as null | ComponentProps<typeof WorkflowCanvas>, port: null as null | DocumentEditorPort }));
vi.mock("next/dynamic", () => ({ default: () => function Canvas(props: ComponentProps<typeof WorkflowCanvas>) {
  const port = useContext(DocumentEditorContext);
  useEffect(() => { probe.canvas = props; probe.port = port; });
  return null;
} }));
vi.mock("./workflow-canvas/workflow-read", async (original) => ({ ...await original<typeof import("./workflow-canvas/workflow-read")>(), readWorkflowPage: vi.fn() }));
vi.mock("./AddDataDialog", () => ({ AddDataDialog: () => null }));
vi.mock("./workflow-canvas/WorkflowAssistantHost", () => ({ useWorkflowAssistant: () => ({ open: false, band: "two" }), WorkflowAssistantDoor: () => null }));
vi.mock("./builder/drawer/use-operations", () => ({ useOperations: () => ({ operations: [] }) }));
vi.mock("./sharing/use-project-people", async (original) => ({ ...await original<typeof import("./sharing/use-project-people")>(), useProjectPeople: () => new Map() }));
const fake = vi.hoisted(() => ({ world: null as unknown }));
vi.mock("./projects/read", () => ({
  useProjectsWorld: () => ({ state: { status: "ready", value: fake.world }, retry: vi.fn(), mutate: vi.fn(), refresh: vi.fn(async () => {}) }),
}));
vi.mock("./use-view-prefs", async (original) => ({
  ...await original<typeof import("./use-view-prefs")>(),
  useViewPrefs: () => ({ view: "grid", sort: "updated", settled: true, setView: vi.fn(), setSort: vi.fn() }),
}));
vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light" }) }));

const bo = { name: "Bo Lindqvist", sqlName: "bo" };
const HERE = "http://instance.test/here", BEFORE = "http://instance.test/before";

let page: ReturnType<typeof mountForm>;
let w: Wire;
let steps: StepsAway;
let at: { href: string };
const gone = vi.fn();
/** Another address loaded: the document ends, so the browser asks. */
const opened = vi.fn();
const hostBlur = HostElement.prototype.blur;

beforeEach(() => {
  page = mountForm();
  // The page leaves a field by itself here, and React hears of it as from a browser.
  HostElement.prototype.blur = function (this: HostElement) {
    if (this.ownerDocument?.activeElement !== this) return;
    hostBlur.call(this);
    this.dispatchEvent(new HostEvent("focusout", { bubbles: true }));
  };
  // Nothing is laid out here; the message under a long name asks where its field is.
  Object.assign(HostElement.prototype, { getBoundingClientRect: () => ({ left: 0, bottom: 0 }) });
  w = wire();
  vi.stubGlobal("fetch", w.fetch);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  for (const id of ["header-crumb-slot", "header-actions-left", "header-actions-right"]) {
    const slot = page.document.createElement("div");
    slot.setAttribute("id", id);
    page.document.body.appendChild(slot);
  }
  at = { href: HERE };
  const entries = [{ key: "before", index: 0, href: BEFORE }, { key: "here", index: 1, href: HERE }];
  const current = () => entries.find((entry) => entry.href === at.href)!;
  Object.assign(window, {
    setTimeout, clearTimeout,
    location: { assign: opened, origin: "http://instance.test", pathname: "/here", search: "", hash: "", get href() { return at.href; } },
    history: { state: null, go: (by: number) => { at.href = entries[current().index + by].href; steps.own(); }, pushState: (_: unknown, __: string, href: string) => { at.href = href; } },
    navigation: { get currentEntry() { return current(); }, entries: () => entries },
  });
  gone.mockReset(); opened.mockReset(); router.push.mockReset();
  steps = watchStepsAway({ go: gone, over: () => false, say: () => {} });
});
afterEach(() => {
  // An attempt to leave ends with the next touch, as in a browser.
  page.document.dispatchEvent(new HostEvent("pointerdown", { bubbles: true }));
  steps.stop();
  page.unmount();
  HostElement.prototype.blur = hostBlur;
  Reflect.deleteProperty(HostElement.prototype, "getBoundingClientRect");
  probe.canvas = probe.port = null;
  vi.unstubAllGlobals(); vi.restoreAllMocks();
});

const turn = (work: () => unknown = () => {}) => act(async () => { await work(); await setImmediate(); });
const wait = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
/** The browser shows the page before, and this one hears of it. */
const back = () => turn(() => { at.href = BEFORE; steps.away(); });
const reload = () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};
/** A link in the side menu: whether the page let its press through. */
const follow = async (href = "/maps") => {
  const link = page.document.createElement("a");
  link.setAttribute("href", href);
  page.document.body.appendChild(link);
  const through = vi.fn();
  link.addEventListener("click", through);
  // The press takes the focus from the field first.
  page.document.dispatchEvent(new HostEvent("pointerdown", { bubbles: true }));
  await turn(() => (document.activeElement as HTMLElement | null)?.blur());
  await turn(() => { link.click(); });
  return () => through.mock.calls.length;
};
const named = (label: string) => page.all("input").find((each) => each.getAttribute("aria-label") === label);
const answer = async (method: string, path: string, body: object) => {
  await turn(() => { const [call] = w.pending(method, path); if (!call) throw new Error(`nobody asked ${method} ${path}`); call.ok(body); });
  await wait(150);
};

describe("a workflow", () => {
  const read: PageRead = {
    recipe: { id: "w", name: "Ferries", editRevision: "r1", projectId: null, origin: "workflow", createdAt: "now", updatedAt: "now",
      summary: { nodes: 1, sources: 0, liveOutputs: 0, status: "never_run", count: 1 },
      steps: [{ id: "n", ordinal: 0, operation: "sql_step", parameters: { sql: "SELECT 1", name: "n" }, proposedParameters: null,
        output: null, reads: [], condition: "never_run", conditions: ["never_run"], causes: [], missingInputs: [], inputs: [], latestAttempt: null, lastSuccessAt: null }] },
    layout: { steps: {}, sources: {}, notes: [], updatedAt: null, editRevision: "r1" },
    tables: [], operations: [],
  };
  const RUN = "/api/recipes/w/steps/n/run", NAME = "/api/recipes/w";
  beforeEach(async () => {
    vi.mocked(readWorkflowPage).mockResolvedValue(read);
    await turn(() => page.render(<WorkflowScreen id="w" />));
  });
  const rename = async (to: string) => {
    await page.press(page.button("Ferries"));
    await page.typeIn(named("Workflow name")!, to);
  };
  const run = () => turn(() => { void probe.canvas!.runner.runNode("n"); });
  const NOT_STARTED = { status: 409, code: "run_active", message: "A run is under way." } as const;

  it("is left once its name is stored, also where that waits behind a run that starts", async () => {
    await run();
    expect(w.pending("POST", RUN)).toHaveLength(1);
    await rename("Ferries of Crete");
    await back();
    expect([w.pending("PATCH", NAME).length, savesOpen(), gone.mock.calls.length]).toEqual([0, true, 0]);
    // Nobody has sent the name yet: a reload meanwhile asks.
    expect(reload()).toBe(true);
    await turn(() => w.pending("POST", RUN)[0].refuse(NOT_STARTED.status, NOT_STARTED.code, NOT_STARTED.message));
    await wait(100);
    expect([w.pending("PATCH", NAME)[0].body, gone.mock.calls.length]).toEqual([{ name: "Ferries of Crete" }, 0]);
    await answer("PATCH", NAME, { ...read.recipe, name: "Ferries of Crete", editRevision: "r2" });
    expect(gone).toHaveBeenCalledOnce();
  });

  it("does not wait for a run that starts, nor for the assistant's answer", async () => {
    await run();
    await back();
    expect(gone).toHaveBeenCalledOnce();
    at.href = HERE; gone.mockReset();
    await turn(() => w.pending("POST", RUN)[0].refuse(NOT_STARTED.status, NOT_STARTED.code, NOT_STARTED.message));
    let end: () => void = () => {};
    await turn(() => { void probe.port!.turn(() => new Promise((resolve) => { end = resolve; })).catch(() => {}); });
    expect(probe.port!.sequence.pending).toBe(true);
    expect(reload()).toBe(false);
    await back();
    expect(gone).toHaveBeenCalledOnce();
    // What is typed behind the answer is waited for.
    at.href = HERE; gone.mockReset();
    await rename("Ferries of Crete");
    await back();
    expect([savesOpen(), gone.mock.calls.length]).toEqual([true, 0]);
    end();
  });

  it("keeps a name that is refused, and a reload asks", async () => {
    await rename("Ferries of Crete");
    await back();
    await turn(() => w.pending("PATCH", NAME)[0].refuse(400, "invalid_request", "This name is taken."));
    await wait(150);
    expect([gone.mock.calls.length, at.href]).toEqual([0, HERE]);
    expect(reload()).toBe(true);
  });
});

describe("a number in Settings", () => {
  const SETTINGS = "/api/instance/settings";
  beforeEach(async () => {
    await turn(() => page.render(<LimitsTab />));
    await answer("GET", SETTINGS, instanceReadFixture({}, {}));
  });

  it("is stored before the page is left, though the field was left before", async () => {
    const field = () => page.all("input").find((each) => each.getAttribute("type") === "number")!;
    await page.typeIn(field(), String(Number(field().value) + 1));
    await turn(() => field().blur());
    // On its way with the focus elsewhere: a reload asks, and Back waits.
    expect(savesOpen()).toBe(true);
    expect(reload()).toBe(true);
    await back();
    expect(gone).not.toHaveBeenCalled();
    await answer("PATCH", SETTINGS, instanceReadFixture({}, {}));
    expect(gone).toHaveBeenCalledOnce();
  });

  it("that is refused is not sent once more by the Back that gives it up", async () => {
    const field = () => page.all("input").find((each) => each.getAttribute("type") === "number")!;
    const typed = String(Number(field().value) + 1);
    await page.typeIn(field(), typed);
    await back();
    await turn(() => w.pending("PATCH", SETTINGS)[0].refuse(400, "invalid_request", `${field().getAttribute("data-unit-key")}: Not this one.`));
    await wait(150);
    expect([gone.mock.calls.length, field().value]).toEqual([0, typed]);
    await back();
    expect([gone.mock.calls.length, reload()]).toEqual([1, true]);
    await wait(50);
    expect(w.calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
  });
});

describe("the name of a project", () => {
  const project = (id: string, name: string) => ({ id, name, note: null, createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-02T00:00:00Z",
    mapCount: 0, publishedMapCount: 0, recipeCount: 0, tableCount: 0, sizeBytes: 0, sizeComplete: true, role: "owner", owner: bo });
  beforeEach(async () => {
    fake.world = { projects: [project("a", "Ports"), project("b", "Quays")], maps: [], workflows: [], tables: [] } as unknown as ProjectsWorld;
    await turn(() => page.render(<SignedIn account={bo}><ProjectsScreen /></SignedIn>));
  });
  const field = () => named("Project name");
  const rename = async (from: string, to: string) => {
    await page.press(page.button(`Rename ${from}`));
    await page.typeIn(field()!, to);
  };

  it("is stored before the page is left", async () => {
    await rename("Ports", "Ports of Crete");
    await back();
    expect(gone).not.toHaveBeenCalled();
    await answer("PATCH", "/api/projects/a", project("a", "Ports of Crete"));
    expect(gone).toHaveBeenCalledOnce();
  });

  it("that is refused while another is typed comes back after it, as it was typed", async () => {
    await rename("Ports", "Ports of Crete");
    await turn(() => field()!.blur());
    await rename("Quays", "Quays of Crete");
    await turn(() => w.pending("PATCH", "/api/projects/a")[0].refuse(400, "invalid_request", "This name is taken."));
    expect(field()!.value).toBe("Quays of Crete");
    // The other one is stored, and Back still finds the first.
    await back();
    await answer("PATCH", "/api/projects/b", project("b", "Quays of Crete"));
    expect([gone.mock.calls.length, at.href, field()!.value, field()!.getAttribute("aria-invalid")]).toEqual([0, HERE, "Ports of Crete", "true"]);
    expect(reload()).toBe(true);
  });

  it("that is refused says why under its field, also once another project is renamed", async () => {
    await rename("Ports", "Ports of Crete");
    await turn(() => field()!.blur());
    await turn(() => w.pending("PATCH", "/api/projects/a")[0].refuse(400, "invalid_request", "This name is taken."));
    const why = () => page.document.getElementById(field()!.getAttribute("aria-describedby")!)?.textContent;
    expect([field()!.value, why()]).toEqual(["Ports of Crete", "This name is taken."]);
    await rename("Quays", "Quays of Crete");
    expect(field()!.getAttribute("aria-invalid")).toBeNull();
    await turn(() => field()!.blur());
    await answer("PATCH", "/api/projects/b", project("b", "Quays of Crete"));
    expect([field()!.value, field()!.getAttribute("aria-invalid"), why()]).toEqual(["Ports of Crete", "true", "This name is taken."]);
    // Typed over, it is another name.
    await page.typeIn(field()!, "Ports of Rhodes");
    expect(field()!.getAttribute("aria-describedby")).toBeNull();
  });

  it("that is refused is not sent once more by the Back that gives it up", async () => {
    await rename("Ports", "Ports of Crete");
    await back();
    await turn(() => w.pending("PATCH", "/api/projects/a")[0].refuse(400, "invalid_request", "This name is taken."));
    await wait(150);
    expect([gone.mock.calls.length, at.href, field()!.value]).toEqual([0, HERE, "Ports of Crete"]);
    await back();
    expect([gone.mock.calls.length, reload()]).toEqual([1, true]);
    await wait(50);
    expect(w.calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
  });

  it("that is too long is not sent, and a reload asks before it goes", async () => {
    const long = "x".repeat(200);
    await rename("Ports", long);
    expect(reload()).toBe(true);
    expect([field()!.value, w.pending("PATCH", "/api/projects/a").length]).toEqual([long, 0]);
    await back();
    await wait(150);
    expect([gone.mock.calls.length, field()!.value]).toEqual([0, long]);
  });

  it("that is too long is not thrown away by a link: the browser asks", async () => {
    const long = "x".repeat(200);
    await rename("Ports", long);
    const through = await follow();
    expect([through(), opened.mock.calls, reload(), field()!.value]).toEqual([0, [["http://instance.test/maps"]], true, long]);
  });

  it("that was refused is not thrown away by a link: the browser asks", async () => {
    await rename("Ports", "Ports of Crete");
    await turn(() => field()!.blur());
    await turn(() => w.pending("PATCH", "/api/projects/a")[0].refuse(400, "invalid_request", "This name is taken."));
    const through = await follow();
    expect([through(), opened.mock.calls, reload(), field()!.value]).toEqual([0, [["http://instance.test/maps"]], true, "Ports of Crete"]);
  });

  it("that was refused is asked about also where the press on the link sends it again", async () => {
    await rename("Ports", "Ports of Crete");
    await back();
    await turn(() => w.pending("PATCH", "/api/projects/a")[0].refuse(400, "invalid_request", "This name is taken."));
    await wait(150);
    // Back brought it into its field, with the cursor in it.
    expect(document.activeElement).toBe(field());
    const through = await follow();
    expect([through(), opened.mock.calls, w.pending("PATCH", "/api/projects/a").length, reload()]).toEqual([0, [["http://instance.test/maps"]], 1, true]);
  });

  it("that was refused is not thrown away by another project's card either, which is no link to the browser", async () => {
    const card = () => page.all("[role=\"link\"]").find((each) => each.getAttribute("aria-label") === "Open Quays")!;
    await page.press(card());
    expect([router.push.mock.calls, opened.mock.calls]).toEqual([[["/projects/b"]], []]);
    await rename("Ports", "Ports of Crete");
    await turn(() => field()!.blur());
    await turn(() => w.pending("PATCH", "/api/projects/a")[0].refuse(400, "invalid_request", "This name is taken."));
    await page.press(card());
    expect([router.push.mock.calls.length, opened.mock.calls, reload()]).toEqual([1, [["/projects/b"]], true]);
  });

  it("is on its way when a link is followed, and nobody asks", async () => {
    await rename("Ports", "Ports of Crete");
    const through = await follow();
    expect([through(), opened.mock.calls.length, w.pending("PATCH", "/api/projects/a").length]).toEqual([1, 0, 1]);
  });

  it("with nothing typed is no reason to ask or to wait", async () => {
    await page.press(page.button("Rename Ports"));
    expect(reload()).toBe(false);
    await back();
    expect(gone).toHaveBeenCalledOnce();
  });
});
