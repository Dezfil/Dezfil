import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TableInspection } from "../api";
import type { RecipeSummary } from "../builder/drawer/recipe-model";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { TableOrigin } from "./TableOrigin";
import { UpdatedChip } from "./UpdatedChip";

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

const result = {
  id: "t", name: "rates", source: "operation", sourceParams: { operation: "hotspot" }, sourceFilename: null, geometryRecord: null,
  inputs: [{ id: "a", name: "stops", currentName: "stops", missing: false }],
} as unknown as TableInspection;
const flow = (step: Record<string, unknown>) => [{
  id: "r", name: "Flow", steps: [{ id: "s", ordinal: 0, operation: "hotspot", output: { id: "t", name: "rates" }, condition: "stale", causes: [{ reason: "input_changed", tableName: "stops" }], missingInputs: [], latestAttempt: null, ...step }],
}] as unknown as RecipeSummary[];

let host: ReturnType<typeof installDomHost>, container: HostElement, root: ReturnType<typeof createRoot>;
let answers: Record<string, () => Promise<Response> | Response>;
beforeEach(() => {
  host = installDomHost();
  answers = { "GET /api/operations": () => Response.json({ operations: [{ id: "hotspot", label: "Hotspot analysis (Getis-Ord Gi*)" }] }) };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const answer = answers[`${init?.method ?? "GET"} ${url}`];
    if (!answer) throw new Error(`unexpected ${url}`);
    return answer();
  }));
  container = host.document.body.appendChild(host.document.createElement("div"));
  root = createRoot(container as unknown as Element);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.document.body.removeChild(container);
  vi.unstubAllGlobals();
  host.uninstall();
});
const flush = () => act(async () => { for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
const show = async (props: Partial<Parameters<typeof TableOrigin>[0]>) => {
  await act(async () => root.render(<TableOrigin table={result} own recipes={null} onSettled={() => {}} onUpdate={() => {}} changing={false} {...props} />));
  await flush();
};
const lines = () => container.querySelectorAll("p").map((p) => p.textContent);
const button = () => container.querySelector("[data-detail-rerun]");

it("names the tool as Tools does, runs it again in place, and says how that goes", async () => {
  let accept!: (response: Response) => void;
  answers["POST /api/recipes/r/steps/s/run"] = () => new Promise((resolve) => { accept = resolve; });
  answers["GET /api/operations/runs/j"] = () => Response.json({ run: { state: "succeeded" } });
  const onSettled = vi.fn();
  await show({ recipes: flow({}), onSettled });
  expect(lines()).toEqual(["Made by Hotspot analysis (Getis-Ord Gi*) from stops", "Out of date: stops changedRe-run"]);
  await act(async () => { button()!.focus(); button()!.click(); });
  expect(lines()[1]).toBe("Running…");
  expect(host.document.activeElement).toBe(container.querySelectorAll("p")[1]);
  await act(async () => accept(Response.json({ run: { members: [{ jobId: "j" }] } })));
  await flush();
  expect(onSettled).toHaveBeenCalledTimes(1);
  // The workflows still tell of the time before the run; the line waits for them.
  expect(lines()[1]).toBe("Running…");
  await show({ recipes: flow({ condition: "current", causes: [] }), onSettled });
  expect(lines()[1]).toBe("Up to dateRe-run");
});

it("says why a run did not start", async () => {
  answers["POST /api/recipes/r/steps/s/run"] = () => Response.json({ error: { code: "run_in_flight", message: "This workflow is running." } }, { status: 409 });
  await show({ recipes: flow({}) });
  await act(async () => button()!.click());
  await flush();
  await show({ recipes: flow({}) });
  expect(lines()[1]).toBe("It was not re-run: This workflow is running.Re-run");
});

it("follows a run that was going when the page came", async () => {
  const onSettled = vi.fn();
  answers["GET /api/operations/runs/j"] = () => Response.json({ run: { state: "succeeded" } });
  await show({ recipes: flow({ latestAttempt: { id: "j", state: "running" } }), onSettled });
  expect(lines()[1]).toBe("Running…");
  expect(onSettled).toHaveBeenCalledTimes(1);
});

it("asks for neither tools nor connections where the lines need none, and cuts a very long address", async () => {
  const url = `https://example.test/${"a".repeat(300)}.csv`;
  await show({ table: { ...result, source: "url", sourceParams: { url }, inputs: null } as TableInspection, recipes: [] });
  expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  expect(lines()).toEqual([`Imported from ${url}`]);
  const cut = container.querySelector("[data-hint]");
  expect(cut?.getAttribute("data-hint")).toBe(`Imported from ${url}`);
  // Reachable by keyboard, and by a press on a phone.
  expect(cut?.getAttribute("tabindex")).toBe("0");
  await show({ own: false, table: { ...result, source: "postgis", sourceParams: null, inputs: null } as TableInspection, recipes: [] });
  expect(lines()).toEqual(["Copied from a PostGIS database"]);
  expect(vi.mocked(fetch)).not.toHaveBeenCalled();
});

it("offers a newer Overture release to the owner, and asks for the list on no other page", async () => {
  const table = { ...result, source: "overture", sourceParams: { theme: "places", release: "2026-11-18.0" }, inputs: null } as TableInspection;
  answers["GET /api/imports/overture/releases"] = () => Response.json({ releases: [], latest: "2026-12-16.0", source: "fresh", readAt: null });
  const onUpdate = vi.fn();
  await show({ table, own: false, recipes: [] });
  expect(lines()).toEqual(["Overture places · release 2026-11-18.0"]);
  expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  await show({ table, recipes: [], onUpdate });
  expect(lines()[1]).toBe("Release 2026-12-16.0 is out.Update to it");
  await act(async () => container.querySelectorAll("button")[0].click());
  expect(onUpdate).toHaveBeenCalledWith("2026-12-16.0");
  await show({ table: { ...table, sourceParams: { theme: "places", release: "2026-12-16.0" } } as TableInspection, recipes: [] });
  expect(lines()[1]).toBe("This is the latest release.");
});

it("says nothing of releases when their list cannot be read", async () => {
  answers["GET /api/imports/overture/releases"] = () => Response.json({ error: { code: "egress_blocked", message: "Blocked." } }, { status: 403 });
  await show({ table: { ...result, source: "overture", sourceParams: { theme: "places", release: "2026-11-18.0" }, inputs: null } as TableInspection, recipes: [] });
  expect(lines()).toEqual(["Overture places · release 2026-11-18.0"]);
});

it("the chip with the age opens the exact time on a press, and closes it", async () => {
  await act(async () => root.render(<UpdatedChip at="2026-01-02T03:04:00" />));
  const chip = container.querySelector("[data-updated-chip]")!;
  const tip = container.querySelector('[role="tooltip"]')!;
  expect(chip.textContent).toBe("updated 2 Jan 2026");
  expect(tip.textContent).toBe("2 Jan 2026, 03:04");
  expect(chip.getAttribute("aria-describedby")).toBe(tip.getAttribute("id"));
  const open = () => container.querySelector("[data-open]") !== null;
  expect(open()).toBe(false);
  await act(async () => chip.click());
  expect(open()).toBe(true);
  await act(async () => chip.click());
  expect(open()).toBe(false);
});
