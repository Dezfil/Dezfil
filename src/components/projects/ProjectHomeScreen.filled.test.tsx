import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { watchSaves } from "../auth/open-saves";
import { SignedIn } from "../sharing/signed-in";
import { HostElement } from "../testing/dom-host";
import { mountForm } from "../testing/field-host";
import { ProjectHomeScreen } from "./ProjectHomeScreen";
import { BUILT_IN_PICTURE_BASEMAPS } from "@/lib/test-support/basemaps";

/**
 * A project that holds something: its page still makes a map, a workflow or a
 * table in it, and shows its items as this person looked at a project last.
 * What the page opens and what it lists are held by their own tests.
 */

const page = vi.hoisted(() => ({ adding: false, tables: [{ id: "t1", name: "stops" }] as unknown[], push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: page.push, replace: vi.fn() }), usePathname: () => "/projects/p1" }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("../builder/drawer/use-operations", () => ({ useOperations: () => ({ operations: [] }) }));
vi.mock("../shell/use-project-name", () => ({ invalidateProjects: vi.fn() }));
vi.mock("../shell/ProjectCrumbTail", () => ({ ProjectCrumbTail: () => null }));
vi.mock("../shell/PlainCrumbTail", () => ({ PlainCrumbTail: () => null }));
vi.mock("../sharing/MembersLine", () => ({ MembersLine: () => null }));
vi.mock("./HomeSections", () => ({ HomeSections: ({ view }: { view: string }) => <div data-shown={view} /> }));
vi.mock("./AttentionArea", () => ({ AttentionArea: () => null }));
vi.mock("./home-model", async (original) => ({ ...await original<typeof import("./home-model")>(), homeStats: () => null }));
vi.mock("./home-read", async (original) => ({
  ...await original<typeof import("./home-read")>(),
  useProjectHome: () => ({
    state: { status: "ready", value: {
      record: { id: "p1", name: "Field tests", note: null, role: "owner", createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z" },
      maps: [], workflows: [], tables: page.tables, names: new Map(), lastRuns: new Map(),
    } },
    retry: vi.fn(), refresh: vi.fn(async () => true), confirmMembership: vi.fn(async () => true),
    beginAction: () => ({}), ownsAction: () => true, beginSave: () => ({}), ownsSave: () => true, acceptSave: () => true,
  }),
  useCatalogue: () => ({ state: { status: "pending" }, reload: vi.fn(), retry: vi.fn() }),
}));
vi.mock("../AddDataDialog", () => ({ AddDataDialog: ({ open, projectId }: { open: boolean; projectId: string }) => (open ? <div data-add-data={projectId} /> : null) }));
vi.mock("../NewWorkflowDialog", () => ({ NewWorkflowDialog: ({ projectId }: { projectId: string }) => <div data-new-workflow={projectId} /> }));
vi.mock("../use-upload-queue", () => ({ useUploadQueue: () => ({}) }));

let form: ReturnType<typeof mountForm>;
let stored: unknown;
let sent: [string, string, unknown][];
beforeEach(() => {
  form = mountForm();
  // The menu stands where its button does; the host lays nothing out.
  Object.assign(HostElement.prototype, { getBoundingClientRect: () => ({ top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0 }) });
  page.tables = [{ id: "t1", name: "stops" }];
  page.push.mockClear();
  stored = {};
  sent = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    if (init.method) sent.push([init.method, url, JSON.parse(String(init.body))]);
    if (url === "/api/maps") return Response.json({ id: "m1" }, { status: 201 });
    if (url === "/api/settings") return Response.json({ viewPrefs: stored });
    return Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });
  }));
});
afterEach(() => { form.unmount(); Reflect.deleteProperty(HostElement.prototype, "getBoundingClientRect"); vi.unstubAllGlobals(); });

async function open(files = true) {
  await form.render(<SignedIn account={{ name: "Ada Lovelace", sqlName: "ada" }}><ProjectHomeScreen pictureBasemaps={BUILT_IN_PICTURE_BASEMAPS} id="p1" files={files} /></SignedIn>);
  await form.settle();
}
const menu = () => form.all("[data-new-in-project]")[0]?.querySelector("button");
async function choose(words: string) {
  await form.press(menu()!);
  await form.press(form.all('[role="menuitem"]').find((row) => row.textContent === words)!);
  await form.settle();
}

it("makes a map, a workflow or a table in it, as an empty one does", async () => {
  await open();
  await choose("New workflow");
  expect(form.one("[data-new-workflow]").getAttribute("data-new-workflow")).toBe("p1");
  await choose("Add data");
  expect(form.one("[data-add-data]").getAttribute("data-add-data")).toBe("p1");
  await choose("New map");
  expect(sent).toEqual([["POST", "/api/maps", expect.objectContaining({ projectId: "p1" })]]);
  expect(page.push).toHaveBeenCalledWith("/maps/m1");
});

it("asks about a name or a note that was refused before it makes a map", async () => {
  const letGo = watchSaves({ open: () => false, refused: () => true });
  try {
    await open();
    await choose("New map");
    expect([sent, page.push.mock.calls]).toEqual([[], []]);
    await form.press(form.button("Keep editing"));
    expect(sent).toEqual([]);
    await choose("New map");
    await form.press(form.button("Discard changes"));
    await form.settle();
    expect([sent.length, page.push.mock.calls]).toEqual([1, [["/maps/m1"]]]);
  } finally { letGo(); }
});

it("offers nothing new to somebody who may not add to it, and leaves it to the middle of an empty one", async () => {
  await open(false);
  expect(menu()).toBeUndefined();
  page.tables = [];
  await open();
  expect(menu()).toBeUndefined();
});

it("shows its items as they were looked at last, and never the other way first", async () => {
  stored = { projects: { view: "grid" }, project: { view: "list" } };
  let answer!: () => void;
  const settings = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementationOnce(async (...given) => { await new Promise<void>((resolve) => { answer = resolve; }); return settings(...given); });
  await open();
  const on = () => ["Grid view", "List view"].filter((name) => form.button(name).hasAttribute("data-on"));
  expect([form.all("[data-shown]"), on()]).toEqual([[], []]);
  answer();
  await form.settle();
  expect(form.one("[data-shown]").getAttribute("data-shown")).toBe("list");
  expect(on()).toEqual(["List view"]);
  await form.press(form.button("Grid view"));
  expect(form.one("[data-shown]").getAttribute("data-shown")).toBe("cards");
  expect(sent).toEqual([["PATCH", "/api/settings", { viewPrefs: { project: { view: "grid" } } }]]);
});
