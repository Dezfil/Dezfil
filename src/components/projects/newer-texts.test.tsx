import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { useSyncExternalStore, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as projectRoute from "@/app/api/projects/[id]/route";
import * as projectsRoute from "@/app/api/projects/route";
import { closeMetadataDb } from "@/lib/metadata/db";
import { BUILT_IN_PICTURE_BASEMAPS } from "@/lib/test-support/basemaps";
import { testAccountRequest } from "@/lib/test-support/accounts";
import { ProjectsScreen } from "../ProjectsScreen";
import { SignedIn } from "../sharing/signed-in";
import { HostElement, HostEvent } from "../testing/dom-host";
import { mountForm } from "../testing/field-host";
import type { ProjectRecordWire } from "./home-read";
import { ProjectHomeReader } from "./home-reader";
import { ProjectHomeScreen } from "./ProjectHomeScreen";
import type { ProjectsWorld } from "./read";

/**
 * A project's name and note are saved as their field is left. Where another
 * page of its owner saved another text meanwhile, nothing is written over
 * that one: the text that was typed stays in its field, which says what is
 * stored by now, and the person chooses. Every place that edits one of the
 * two, against the routes that store them.
 */

vi.mock("next/navigation", () => ({ usePathname: () => "/projects/p", useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light" }) }));
vi.mock("../AddDataDialog", () => ({ AddDataDialog: () => null }));
vi.mock("../use-upload-queue", () => ({ useUploadQueue: () => ({}) }));
vi.mock("../shell/use-project-name", () => ({ invalidateProjects: vi.fn() }));
vi.mock("../builder/drawer/use-operations", () => ({ useOperations: () => ({ operations: [] }) }));
vi.mock("../sharing/use-project-people", async (original) => ({ ...await original<typeof import("../sharing/use-project-people")>(), useProjectPeople: () => new Map() }));
vi.mock("../use-view-prefs", async (original) => ({
  ...await original<typeof import("../use-view-prefs")>(),
  useViewPrefs: () => ({ view: "grid", sort: "updated", settled: true, setView: vi.fn(), setSort: vi.fn() }),
}));
const page = vi.hoisted(() => ({ home: null as unknown, visit: { id: "" }, world: null as unknown, changed: new Set<() => void>() }));
vi.mock("./home-read", async (original) => ({
  ...await original<typeof import("./home-read")>(),
  useProjectHome: () => {
    const home = page.home as ProjectHomeReader, { visit } = page;
    const { state } = useSyncExternalStore(home.subscribe, home.getSnapshot);
    return { state, retry: vi.fn(), refresh: () => home.refresh(visit), confirmMembership: vi.fn(), beginAction: () => home.beginAction(visit), ownsAction: home.ownsAction.bind(home),
      beginSave: (field: "name" | "note") => home.beginSave(visit, field), ownsSave: home.ownsSave.bind(home), acceptSave: home.acceptSave.bind(home) };
  },
}));
vi.mock("./read", () => ({
  useProjectsWorld: () => {
    const value = useSyncExternalStore((changed) => { page.changed.add(changed); return () => page.changed.delete(changed); }, () => page.world as ProjectsWorld);
    return { state: { status: "ready", value }, retry: vi.fn(), refresh: vi.fn(async () => {}),
      mutate: (change: (world: ProjectsWorld) => ProjectsWorld) => { page.world = change(page.world as ProjectsWorld); for (const each of page.changed) each(); } };
  },
}));

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const asked = (method: string, body?: object) => testAccountRequest(new Request("http://test/api/projects/p", { method, ...(body && { body: JSON.stringify(body) }) }));
let dir: string, id: string, form: ReturnType<typeof mountForm>;
const blur = HostElement.prototype.blur;
/** Requests wait here where a test lets them. */
let gate: Promise<void> | null;

const stored = async () => (await (await projectRoute.GET(asked("GET"), params(id))).json()) as ProjectRecordWire;
/** The same person, on another page. */
const elsewhere = async (texts: { name?: string; note?: string | null }) => {
  expect((await projectRoute.PATCH(asked("PATCH", texts), params(id))).status).toBe(200);
};

beforeEach(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  vi.stubEnv("DEZFIL_DATA_DIR", path.join(dir, "data"));
  closeMetadataDb();
  id = ((await (await projectsRoute.POST(asked("POST", { name: "Ports" }))).json()) as { id: string }).id;
  await elsewhere({ note: "First pass" });
  gate = null;
  form = mountForm();
  HostElement.prototype.blur = function (this: HostElement) {
    if (this.ownerDocument?.activeElement !== this) return;
    blur.call(this);
    this.dispatchEvent(new HostEvent("focusout", { bubbles: true }));
  };
  Object.assign(HostElement.prototype, { getBoundingClientRect: () => ({ left: 0, bottom: 0 }) });
  for (const slot of ["header-crumb-slot", "header-actions-left", "header-actions-right"]) {
    const element = form.document.createElement("div");
    element.setAttribute("id", slot);
    form.document.body.appendChild(element);
  }
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    expect(url).toBe(`/api/projects/${id}`);
    if (init?.method !== "PATCH") return projectRoute.GET(asked("GET"), params(id));
    const body = JSON.parse(init.body as string) as object;
    await gate;
    return projectRoute.PATCH(asked("PATCH", body), params(id));
  });
});
afterEach(async () => {
  form.unmount();
  HostElement.prototype.blur = blur;
  Reflect.deleteProperty(HostElement.prototype, "getBoundingClientRect");
  vi.unstubAllGlobals(); vi.unstubAllEnvs();
  closeMetadataDb();
  await rm(dir, { recursive: true, force: true });
});

const bo = { name: "Bo Lindqvist", sqlName: "bo" };
const openHome = async () => {
  page.visit = { id };
  const home = new ProjectHomeReader(async () => ({ status: "ready", value: { record: await stored(), maps: [], workflows: [], tables: [], names: new Map(), lastRuns: new Map() } }));
  await home.activate(page.visit);
  page.home = home;
  await form.render(<SignedIn account={bo}><ProjectHomeScreen pictureBasemaps={BUILT_IN_PICTURE_BASEMAPS} id={id} files /></SignedIn>);
};
const openList = async () => {
  page.world = { projects: [{ ...await stored(), role: "owner", owner: bo }], maps: [], workflows: [], tables: [] };
  await form.render(<SignedIn account={bo}><ProjectsScreen /></SignedIn>);
};
interface Place { open: () => Promise<void>; edit: () => Promise<void>; field: "name" | "note"; label: string }
const PLACES: Record<string, Place> = {
  "the name on its card": { open: openList, edit: () => form.press(form.button("Rename Ports")), field: "name", label: "Project name" },
  "the name in the path": { open: openHome, edit: () => form.press(form.all("button").find((each) => each.getAttribute("title")?.startsWith("Rename "))!), field: "name", label: "Project name" },
  "the name in the head": { open: openHome, edit: async () => { await form.press(form.button("More")); await form.press(form.button("Rename")); }, field: "name", label: "Project name" },
  "the note": { open: openHome, edit: () => form.press(form.button("Edit")), field: "note", label: "Project note" },
};

describe.each(Object.entries(PLACES))("%s", (_, { open, edit, field, label }) => {
  const input = () => form.all("input").find((each) => each.getAttribute("aria-label") === label);
  const why = () => form.document.getElementById(input()!.getAttribute("aria-describedby") ?? "")?.textContent ?? null;
  const typed = async (text: string) => { await edit(); await form.typeIn(input()!, text); };
  const leave = async () => { input()!.focus(); await form.pressKey("Enter"); await form.settle(); };

  it("writes nothing over a newer one: it says what is stored, and Escape keeps that", async () => {
    await open();
    await typed("Mine");
    await elsewhere({ [field]: "Theirs" });
    await leave();
    await vi.waitFor(async () => { await form.settle(); expect(input()?.getAttribute("aria-invalid")).toBe("true"); });
    expect((await stored())[field]).toBe("Theirs");
    expect([input()!.value, why()]).toEqual(["Mine", `${field === "name" ? "This project was renamed to" : "The note was changed to"} “Theirs” in the meantime. Enter saves yours instead, Escape keeps that one.`]);
    input()!.focus();
    await form.pressKey("Escape");
    expect(input()).toBeUndefined();
    expect(form.document.body.textContent).toContain("Theirs");
    expect((await stored())[field]).toBe("Theirs");
  });

  it("takes the place of the newer one once the person has seen it, and of no third one", async () => {
    await open();
    await typed("Mine");
    await elsewhere({ [field]: "Theirs" });
    await leave();
    await vi.waitFor(async () => { await form.settle(); expect(why()).toContain("“Theirs”"); });
    await elsewhere({ [field]: "Third" });
    await leave();
    await vi.waitFor(async () => { await form.settle(); expect(why()).toContain("“Third”"); });
    await leave();
    await vi.waitFor(async () => { await form.settle(); expect((await stored())[field]).toBe("Mine"); });
    expect(input()).toBeUndefined();
  });

  it("is saved over its own last one, also where that was still on its way as the field was opened again", async () => {
    await open();
    let go!: () => void;
    gate = new Promise((resolve) => { go = resolve; });
    await typed("Mine");
    input()!.focus(); await form.pressKey("Enter"); await form.settle();
    await typed("Mine again");
    go(); gate = null;
    await vi.waitFor(async () => { await form.settle(); expect((await stored())[field]).toBe("Mine"); });
    await leave();
    await vi.waitFor(async () => { await form.settle(); expect((await stored())[field]).toBe("Mine again"); });
    expect(input()).toBeUndefined();
  });

  it("is saved where the other of the two was changed", async () => {
    await open();
    await typed("Mine");
    await elsewhere(field === "name" ? { note: "Theirs" } : { name: "Theirs" });
    await leave();
    await vi.waitFor(async () => { await form.settle(); expect((await stored())[field]).toBe("Mine"); });
    expect(input()).toBeUndefined();
  });
});
