import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { closePrivateState, openPrivateState } from "./auth/private-state";
import { SignedIn } from "./sharing/signed-in";
import { installDomHost } from "./testing/dom-host";
import { WorkflowsScreen } from "./WorkflowsScreen";
import type { WorkflowListing } from "./workflow-model";

/** A workflow in a project other people are in: the question its bin opens
 * says who loses it, as the server names them when it opens. */
const ada = { name: "Ada Okafor", sqlName: "ada" };
const world = vi.hoisted(() => ({ value: {} as unknown }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/workflows", useSearchParams: () => new URLSearchParams() }));
vi.mock("./scope/use-scope-world", () => ({
  useScopeWorld: () => ({ state: { status: "ready", value: world.value }, known: world.value, retry: () => {}, mutate: () => {}, refresh: async () => {} }),
}));
vi.mock("./builder/drawer/use-operations", () => ({ useOperations: () => ({ operations: [] }) }));

const workflow = (projectId: string | null): WorkflowListing => ({
  id: "w1", name: "Permit geocoding", origin: "workflow", projectId, editRevision: "r1", createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-02T00:00:00Z",
  lastChangedAt: "2026-09-02T00:00:00Z", summary: { status: "never_run", count: 0, nodes: 1, sources: 0, liveOutputs: 2 }, steps: [], owner: ada, home: "ada",
}) as unknown as WorkflowListing;
const PEOPLE = [{ ...ada, role: "owner", deactivated: false }, { name: "Jonas Weber", sqlName: "jonas", role: "viewer", deactivated: false }];

let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>, asked: string[];
beforeEach(() => {
  asked = [];
  closePrivateState(); openPrivateState("ada");
  vi.stubGlobal("fetch", vi.fn(async (url: string) => { asked.push(url); return { ok: true, status: 200, json: async () => ({ people: PEOPLE }) }; }));
  host = installDomHost();
  const container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

async function press(projectId: string | null) {
  const listed = [workflow(projectId)];
  world.value = { projects: [{ id: "p", name: "Survey", role: "owner" }, { id: "h", name: "Harbor", role: "editor", owner: { name: "Bo", sqlName: "bo" } }], all: listed, scoped: listed };
  await act(async () => { root.render(<SignedIn account={ada}><WorkflowsScreen /></SignedIn>); });
  await settle();
  const bin = host.document.querySelector("[data-card-delete]")!;
  expect(asked.filter((url) => url.endsWith("/people"))).toEqual([]);
  await act(async () => { bin.click(); });
  await settle();
  return [bin.textContent, bin.getAttribute("aria-label"), bin.getAttribute("data-hint")];
}

it("names them in one's own project", async () => {
  expect(await press("p")).toEqual(["Delete? 1 person loses it too", "Confirm deleting Permit geocoding. Jonas loses it too.", "Click again to delete. Jonas loses it too. Its 2 datasets stay in Data."]);
  expect(asked.filter((url) => url.endsWith("/people"))).toEqual(["/api/projects/p/people"]);
});

it("names nobody of somebody else's project, and asks for nobody", async () => {
  expect(await press("h")).toEqual(["Delete? Others lose it too", "Confirm deleting Permit geocoding. Everyone in Harbor loses it too.", "Click again to delete. Everyone in Harbor loses it too. Its 2 datasets stay in Data."]);
  expect(asked.filter((url) => url.endsWith("/people"))).toEqual([]);
});

it("asks as before for a workflow in no project", async () => {
  expect(await press(null)).toEqual(["Delete? 2 datasets stay", "Confirm deleting Permit geocoding", "Click again to delete. Its 2 datasets stay in Data."]);
});
