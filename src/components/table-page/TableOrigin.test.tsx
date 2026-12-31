import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TableInspection } from "../api";
import type { RecipeSummary } from "../builder/drawer/recipe-model";
import { HostEvent, installDomHost, type HostElement } from "../testing/dom-host";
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

const refusal = (status: number, code: string, message: string) => () => Response.json({ error: { code, message } }, { status });
const runs = (...of: (Record<string, unknown> & { id: string })[]) => () => Response.json({
  runs: of.map(({ id, ...member }) => ({ id, members: [{ stepId: "s", jobId: null, state: "pending", stoppedBy: null, stoppedReason: null, attempt: null, ...member }] })),
});
/** The run before the one that is started here. */
const OLD = { id: "old", jobId: "i", state: "succeeded" };

let host: ReturnType<typeof installDomHost>, container: HostElement, root: ReturnType<typeof createRoot>;
let answers: Record<string, (init?: RequestInit) => Promise<Response> | Response>;
let asked: string[];
beforeEach(() => {
  host = installDomHost();
  vi.useFakeTimers();
  asked = [];
  answers = {
    "GET /api/operations": () => Response.json({ operations: [{ id: "hotspot", label: "Hotspot analysis (Getis-Ord Gi*)" }] }),
    "GET /api/recipes/r/runs": runs(OLD),
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = `${init?.method ?? "GET"} ${url}`;
    asked.push(call);
    const answer = answers[call];
    if (!answer) throw new TypeError("Failed to fetch");
    return answer(init);
  }));
  container = host.document.body.appendChild(host.document.createElement("div"));
  root = createRoot(container as unknown as Element);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.document.body.removeChild(container);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  host.uninstall();
});
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const show = async (props: Partial<Parameters<typeof TableOrigin>[0]>) => {
  await act(async () => root.render(<TableOrigin table={result} own recipes={null} onSettled={() => {}} onUpdate={() => {}} changing={false} {...props} />));
  await pass(0);
};
const look = (visibilityState: "visible" | "hidden") => act(async () => {
  Object.assign(host.document, { visibilityState });
  host.document.dispatchEvent(new HostEvent("visibilitychange"));
  await vi.advanceTimersByTimeAsync(0);
});
const lines = () => container.querySelectorAll("p").map((p) => p.textContent);
const button = () => container.querySelector("[data-detail-rerun]");
const press = async () => { await act(async () => button()!.click()); await pass(0); };
const count = (call: string) => asked.filter((each) => each === call).length;
const START = "POST /api/recipes/r/steps/s/run";
const RUNS = "GET /api/recipes/r/runs";
const LOST = "The answer got lost, so it is not known whether this table was re-run.Re-run";

describe("running it again", () => {
  it("names the tool as Tools does, runs it in place, and says how that goes", async () => {
    let accept!: (response: Response) => void;
    answers[START] = () => new Promise((resolve) => { accept = resolve; });
    const onSettled = vi.fn();
    await show({ recipes: flow({}), onSettled });
    expect(lines()).toEqual(["Made by Hotspot analysis (Getis-Ord Gi*) from stops", "Out of date: stops changedRe-run"]);
    await act(async () => { button()!.focus(); button()!.click(); });
    await pass(0);
    expect(lines()[1]).toBe("Running…");
    expect(host.document.activeElement).toBe(container.querySelectorAll("p")[1]);
    await act(async () => accept(Response.json({ run: { id: "new", members: [{ jobId: "j" }] } })));
    await pass(0);
    expect(onSettled).toHaveBeenCalledTimes(1);
    // The workflows still tell of the time before the run; the line waits for them.
    expect(lines()[1]).toBe("Running…");
    answers[RUNS] = runs({ id: "new", jobId: "j", state: "running" }, OLD);
    await show({ recipes: flow({ latestAttempt: { id: "j", state: "running" } }), onSettled });
    await pass(3_000);
    expect(lines()[1]).toBe("Running…");
    expect(onSettled).toHaveBeenCalledTimes(1);
    answers[RUNS] = runs({ id: "new", jobId: "j", state: "succeeded" }, OLD);
    await pass(1_000);
    expect(onSettled).toHaveBeenCalledTimes(2);
    await show({ recipes: flow({ condition: "current", causes: [], latestAttempt: { id: "j", state: "succeeded" } }), onSettled });
    expect(lines()[1]).toBe("Up to dateRe-run");
  });

  it("says why a run did not start, until a later run has finished", async () => {
    answers[START] = refusal(409, "run_in_flight", "This workflow is running.");
    const before = { latestAttempt: { id: "i", state: "succeeded" } };
    await show({ recipes: flow(before) });
    await press();
    await show({ recipes: flow(before) });
    expect(lines()[1]).toBe("It was not re-run: This workflow is running.Re-run");
    await show({ recipes: flow({ condition: "current", causes: [], latestAttempt: { id: "k", state: "succeeded" } }) });
    expect(lines()[1]).toBe("Up to dateRe-run");
  });

  it("sends nothing where the workflow's runs cannot be read, and says so", async () => {
    answers[RUNS] = () => new Response("<html>", { status: 502 });
    await show({ recipes: flow({}) });
    await press();
    await show({ recipes: flow({}) });
    expect(lines()[1]).toBe("It was not re-run: The server did not answer.Re-run");
    expect(count(START)).toBe(0);
  });

  const lost: [string, () => Response][] = [
    ["the line is cut", () => { throw new TypeError("Failed to fetch"); }],
    ["a proxy is busy", () => new Response("<html>", { status: 503 })],
    ["a proxy was asked too often", () => new Response("Slow down.", { status: 429 })],
    ["a proxy gave up", () => new Response("<html>", { status: 504 })],
    ["a proxy answers in a form of its own", () => Response.json({ error: { code: "502", message: "Bad gateway." } }, { status: 502 })],
  ];
  it.each(lost)("does not say that it was not re-run where %s: the workflow's runs have it", async (_, start) => {
    answers[START] = () => { answers[RUNS] = runs({ id: "new", jobId: "j", state: "running" }, OLD); return start(); };
    const onSettled = vi.fn();
    await show({ recipes: flow({}), onSettled });
    await press();
    expect(onSettled).toHaveBeenCalledTimes(1);
    await show({ recipes: flow({ latestAttempt: { id: "j", state: "running" } }), onSettled });
    expect(lines()[1]).toBe("Running…");
    expect(count(START)).toBe(1);
    // And nothing of it stands once the run is known to have ended.
    await show({ recipes: flow({ condition: "current", causes: [], latestAttempt: { id: "j", state: "succeeded" } }), onSettled });
    expect(lines()[1]).toBe("Up to dateRe-run");
  });

  it("leaves it open where a minute shows only runs from before, until a later look shows one that finished", async () => {
    answers[START] = lost[1][1];
    const onSettled = vi.fn();
    const before = { latestAttempt: { id: "i", state: "succeeded" } };
    await show({ recipes: flow(before), onSettled });
    await press();
    expect(lines()[1]).toBe("Running…");
    await pass(70_000);
    await show({ recipes: flow(before), onSettled });
    expect(lines()[1]).toBe(LOST);
    // Looked at again, the page reads the workflows again.
    expect(onSettled).toHaveBeenCalledTimes(1);
    await look("hidden");
    expect(onSettled).toHaveBeenCalledTimes(1);
    await look("visible");
    expect(onSettled).toHaveBeenCalledTimes(2);
    await show({ recipes: flow(before), onSettled });
    expect(lines()[1]).toBe(LOST);
    await show({ recipes: flow({ condition: "current", causes: [], latestAttempt: { id: "j", state: "succeeded" } }), onSettled });
    expect(lines()[1]).toBe("Up to dateRe-run");
    expect(count(START)).toBe(1);
  });

  it("knows a start whose answer got lost for refused when its run was there and is gone", async () => {
    let looks = 0;
    answers[START] = () => {
      answers[RUNS] = () => ((looks += 1) < 3 ? runs({ id: "new" }, OLD)() : runs(OLD)());
      return new Response("<html>", { status: 504 });
    };
    await show({ recipes: flow({}) });
    await press();
    await pass(5_000);
    await show({ recipes: flow({}) });
    expect(lines()[1]).toBe("It was not re-run.Re-run");
  });
});

describe("a run that was going when the page came", () => {
  const going = () => flow({ latestAttempt: { id: "j", state: "running" } });
  const RUNNING = runs({ id: "new", jobId: "j", state: "running" }, OLD), ENDED = runs({ id: "new", jobId: "j", state: "succeeded" }, OLD);

  it("is followed to its end by somebody who may read the workflow and not the job", async () => {
    const onSettled = vi.fn();
    answers["GET /api/operations/runs/j"] = refusal(404, "not_found", "Not found.");
    answers[RUNS] = RUNNING;
    await show({ own: false, recipes: going(), onSettled });
    await pass(30_000);
    expect(lines()[1]).toBe("Running…");
    expect(onSettled).not.toHaveBeenCalled();
    answers[RUNS] = ENDED;
    await pass(1_000);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it("is followed further where the workflow, read again, still says that it runs", async () => {
    const onSettled = vi.fn();
    answers[RUNS] = ENDED;
    await show({ own: false, recipes: going(), onSettled });
    await pass(1_000);
    expect(onSettled).toHaveBeenCalledTimes(1);
    await show({ own: false, recipes: going(), onSettled });
    await pass(1_000);
    expect(onSettled).toHaveBeenCalledTimes(2);
  });

  it("is asked for less and less while no answer comes, and found when the server is back", async () => {
    const onSettled = vi.fn();
    answers[RUNS] = () => new Response("<html>", { status: 502 });
    await show({ recipes: going(), onSettled });
    await pass(120_000);
    expect(count(RUNS)).toBeLessThan(12);
    expect(onSettled).not.toHaveBeenCalled();
    answers[RUNS] = ENDED;
    await pass(90_000);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it("is asked for only while somebody looks at the page, and not after they left it", async () => {
    const onSettled = vi.fn();
    answers[RUNS] = RUNNING;
    await show({ recipes: going(), onSettled });
    await pass(2_000);
    await look("hidden");
    await pass(1_000);
    const before = count(RUNS);
    expect(before).toBeGreaterThan(1);
    await pass(600_000);
    expect(count(RUNS)).toBe(before);
    answers[RUNS] = ENDED;
    await look("visible");
    await pass(1_000);
    expect(onSettled).toHaveBeenCalledTimes(1);
    answers[RUNS] = RUNNING;
    await show({ recipes: going(), onSettled });
    await pass(2_000);
    await act(async () => root.render(<p>Elsewhere</p>));
    const left = count(RUNS);
    await pass(60_000);
    expect(count(RUNS)).toBe(left);
  });

  it("says that it was cancelled", async () => {
    answers[RUNS] = runs({ id: "new", jobId: "j", state: "failed", stoppedBy: "cancelled", attempt: { state: "cancelled" } }, OLD);
    await show({ recipes: going() });
    await pass(1_000);
    await show({ recipes: flow({ latestAttempt: { id: "j", state: "cancelled" } }) });
    expect(lines()[1]).toBe("The last run was cancelled.Re-run");
  });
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

it("says which columns the last refresh brought as text, and why", async () => {
  const table = { ...result, source: "url", inputs: null, sourceParams: { url: "https://example.test/a.csv", csvColumns: { commaNumbers: ["wert"], texts: [], asText: [{ column: "wert", value: "k. A." }] } } } as TableInspection;
  await show({ table, recipes: [] });
  expect(lines()[1]).toBe("The column “wert” came as text this time, because “k. A.” is not a number like the others. Correct the file at its link, then refresh again.");
});

describe("Overture's releases", () => {
  const RELEASES = "GET /api/imports/overture/releases";
  const HOUR = 3_600_000;
  const own = { ...result, source: "overture", sourceParams: { theme: "places", release: "2026-12-16.0" }, inputs: null } as TableInspection;
  const older = { ...own, sourceParams: { theme: "places", release: "2026-11-18.0" } } as TableInspection;
  /** The server's list, read from Overture that many hours ago. */
  const list = (hours: number, source = "fresh") => () => Response.json(
    { releases: [], latest: "2026-12-16.0", source, readAt: new Date(Date.now() - hours * HOUR).toISOString() },
    { headers: { date: new Date().toUTCString() } },
  );
  const LATEST = "This is the latest release.";

  it("offers a newer one to the owner, and asks for the list on no other page", async () => {
    answers[RELEASES] = list(1);
    const onUpdate = vi.fn();
    await show({ table: older, own: false, recipes: [] });
    expect(lines()).toEqual(["Overture places · release 2026-11-18.0"]);
    expect(asked).toEqual([]);
    await show({ table: older, recipes: [], onUpdate });
    expect(lines()[1]).toBe("Release 2026-12-16.0 is out.Update to it");
    await act(async () => container.querySelectorAll("button")[0].click());
    expect(onUpdate).toHaveBeenCalledWith("2026-12-16.0");
    await show({ table: own, recipes: [] });
    expect(lines()[1]).toBe(LATEST);
  });

  it("says nothing when their list cannot be read", async () => {
    answers[RELEASES] = refusal(403, "egress_blocked", "Blocked.");
    await show({ table: older, recipes: [] });
    expect(lines()).toEqual(["Overture places · release 2026-11-18.0"]);
  });

  it("claims the latest one only as long as the list is just read, and asks again when the page is looked at", async () => {
    answers[RELEASES] = list(4);
    await show({ table: own, recipes: [] });
    expect(lines()[1]).toBe(LATEST);
    await look("hidden");
    await pass(2 * HOUR - 60_000);
    expect(lines()[1]).toBe(LATEST);
    await pass(2 * 60_000);
    // Four hours old when it came, six now.
    expect(lines()).toHaveLength(1);
    await pass(HOUR);
    expect(count(RELEASES)).toBe(1);
    answers[RELEASES] = list(0);
    await look("visible");
    expect(count(RELEASES)).toBe(2);
    expect(lines()[1]).toBe(LATEST);
  });

  it("goes on offering a newer one from a list that has grown old", async () => {
    answers[RELEASES] = list(4);
    await show({ table: older, recipes: [] });
    answers[RELEASES] = () => new Response("<html>", { status: 502 });
    await pass(3 * HOUR);
    expect(lines()[1]).toBe("Release 2026-12-16.0 is out.Update to it");
  });

  it("does not ask without end while the list stays old", async () => {
    answers[RELEASES] = list(9, "earlier");
    await show({ table: own, recipes: [] });
    await pass(10 * HOUR);
    expect(lines()).toHaveLength(1);
    expect(count(RELEASES)).toBe(1);
  });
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
