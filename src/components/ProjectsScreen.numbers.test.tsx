import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { closePrivateState, openPrivateState } from "./auth/private-state";
import type { ProjectOverview } from "./projects/model";
import type { ProjectsWorld } from "./projects/read";
import { ProjectsScreen } from "./ProjectsScreen";
import { mountForm } from "./testing/field-host";

/** Projects of one name that nothing else tells apart have a number here, the
 * same as in the project filter and in every question that names one. */
const held = vi.hoisted(() => ({ view: "grid", world: null as unknown }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("./builder/drawer/use-operations", () => ({ useOperations: () => ({ operations: [] }) }));
vi.mock("./use-view-prefs", async (original) => ({
  ...(await original<typeof import("./use-view-prefs")>()),
  useViewPrefs: () => ({ view: held.view, sort: "updated", settled: true, setView: vi.fn(), setSort: vi.fn() }),
}));
vi.mock("./projects/read", () => ({
  useProjectsWorld: () => ({ state: { status: "ready", value: held.world }, retry: vi.fn(), mutate: vi.fn(), refresh: vi.fn(async () => {}) }),
}));

const project = (id: string, name: string, day: number): ProjectOverview => ({
  id, name, note: null, createdAt: "2026-09-01T00:00:00Z", updatedAt: `2026-09-0${day}T00:00:00Z`,
  mapCount: 1, publishedMapCount: 0, recipeCount: 0, tableCount: 0, sizeBytes: 0, sizeComplete: true, role: "owner",
});
const person = (name: string, role: string) => ({ name, sqlName: name.toLowerCase(), role, deactivated: false });

let page: ReturnType<typeof mountForm>;
beforeEach(() => {
  openPrivateState("bo");
  held.world = { projects: [project("t3", "Twin", 4), project("t2", "Twin", 3), project("t1", "Twin", 2), project("p", "Port", 1)], maps: [], workflows: [], tables: [] } satisfies ProjectsWorld;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json({ people: [person("Bo", "owner"), ...(String(url).includes("t2") ? [person("Mara", "viewer")] : [])] })));
  page = mountForm();
});
afterEach(() => { page.unmount(); closePrivateState(); vi.unstubAllGlobals(); });

it.each(["grid", "list"])("numbers the two that only their owner sees, and not the shared one (%s)", async (view) => {
  held.view = view;
  await page.render(<ProjectsScreen />);
  await page.settle();
  const said = (label: string) => page.all("[aria-label]").map((at) => at.getAttribute("aria-label")!).filter((each) => each.startsWith(label));
  expect(page.all("[data-project-number]").map((mark) => mark.textContent)).toEqual(["No. 2", "No. 1"]);
  expect(said("Open ")).toEqual(["Open Twin (No. 2)", "Open Twin", "Open Twin (No. 1)", "Open Port"]);
  expect(said("Delete ")).toEqual(["Delete Twin (No. 2)", "Delete Twin", "Delete Twin (No. 1)", "Delete Port"]);
});
