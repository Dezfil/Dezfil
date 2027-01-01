import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saidOf } from "@/lib/query/plain-engine";
import type { TableInspection, TableListing } from "./api";
import { ExceptionStrip } from "./builder/ExceptionStrip";
import { RunFoot } from "./builder/drawer/RunFoot";
import type { RecipeSummary } from "./builder/drawer/recipe-model";
import { publishRecipeNotes } from "./builder/drawer/recipe-notes";
import { TableOrigin } from "./table-page/TableOrigin";
import { installDomHost, type HostElement } from "./testing/dom-host";
import { ErrorNote } from "./ui/ErrorNote";
import { EngineWords } from "./ui/EngineWords";
import { composeLog } from "./workflow-canvas/messages";
import { callouts } from "./workflow-canvas/node-panel-model";
import type { NodeMember } from "./workflow-canvas/graph";
import { RunConfirmDialog, type PlanRow } from "./workflow-canvas/RunConfirmDialog";
import type { RunPlan } from "./workflow-canvas/use-workflow-run";
import { memberWord, type RunMember, type WorkflowRun } from "./workflow-canvas/run-overlay";

/**
 * A run that failed is told of in a line, on a card and on the canvas, where
 * no note stands. The database's own words are there wherever the app has no
 * better ones, and nothing points to them where they are not.
 */

vi.mock("./ui/Dialog", () => ({ Dialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

const UNKNOWN = "Invalid Input Error: Something of its own";
const COLUMN = 'Binder Error: Referenced column "severty" not found in FROM clause!';
const POINTER = "Technical detail has the database’s own words for it.";

const table = {
  id: "t", name: "near", source: "operation", sourceParams: { operation: "buffer" }, sourceFilename: null, geometryRecord: null, inputs: [],
} as unknown as TableInspection;
const flow = (message: string | null) => [{
  id: "r", name: "Flow", steps: [{ id: "s", ordinal: 0, operation: "buffer", output: { id: "t", name: "near" }, condition: "stale", causes: [{ reason: "input_changed", tableId: "a", tableName: "stops" }], inputs: [], missingInputs: [],
    latestAttempt: message === null ? null : { id: "j", state: "failed", error: { code: "sql_error", message } } }],
}] as unknown as RecipeSummary[];

let host: ReturnType<typeof installDomHost>, container: HostElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  host = installDomHost();
  container = host.document.body.appendChild(host.document.createElement("div"));
  root = createRoot(container as unknown as Element);
});
afterEach(async () => {
  await act(async () => root.unmount());
  publishRecipeNotes({ recipes: [], tables: [], labels: {} });
  host.document.body.removeChild(container);
  vi.unstubAllGlobals();
  host.uninstall();
});
const detail = () => container.querySelector("details")?.textContent ?? null;

describe("a failed run", () => {
  it("on a table's page has the database's words under the line", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ operations: [] })));
    const line = async (message: string) => {
      await act(async () => root.render(<TableOrigin table={table} own recipes={flow(message)} onSettled={() => {}} onUpdate={() => {}} changing={false} />));
      return container.querySelector('[data-run-state="failed"]')!.querySelector("span")!.textContent;
    };
    expect(await line(UNKNOWN)).toBe("The last run failed: The query could not be run.");
    expect(detail()).toBe(`Technical detail${UNKNOWN}`);
    expect(await line(COLUMN)).toBe("The last run failed: There is no column called “severty” in what this query reads. Check how it is written. If you mean the text, put it in single quotes: 'severty'.");
    expect(detail()).toBe(`Technical detail${COLUMN}`);
    expect(await line("The table “stops” is empty.")).toBe("The last run failed: The table “stops” is empty.");
    expect(detail()).toBeNull();
  });

  it("that a table's page could not start has them too", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => init?.method === "POST"
      ? Response.json({ error: { code: "sql_error", message: UNKNOWN } }, { status: 400 })
      : Response.json({ operations: [], runs: [] })));
    const onSettled = vi.fn();
    const show = () => act(async () => root.render(<TableOrigin table={table} own recipes={flow(null)} onSettled={onSettled} onUpdate={() => {}} changing={false} />));
    await show();
    await act(async () => container.querySelector("[data-detail-rerun]")!.click());
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalled());
    // The workflows are read again.
    await show();
    expect(detail()).toBe(`Technical detail${UNKNOWN}`);
    expect(container.textContent).toContain("It was not re-run: The query could not be run.");
  });

  it("on a layer's card has them in the strip", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { code: "sql_error", message: UNKNOWN } }, { status: 400 })));
    publishRecipeNotes({ recipes: flow(null), tables: [{ id: "t", name: "near" }] as unknown as TableListing[], labels: { buffer: "Buffer" } });
    await act(async () => root.render(<ExceptionStrip layer={{ id: "l", sql: "SELECT * FROM near" }} />));
    expect([container.textContent, detail()]).toEqual([expect.stringContaining("stops changed"), null]);
    await act(async () => container.querySelector("[data-strip-rerun]")!.click());
    await vi.waitFor(() => expect(detail()).toBe(`Technical detail${UNKNOWN}`));
    expect(container.textContent).toContain("The query could not be run.");
    expect(container.textContent).not.toContain(POINTER);
  });

  it("on the canvas says so without pointing to words that are not there", () => {
    const attempt = { state: "failed", error: { code: "sql_error", message: UNKNOWN } } as unknown as RunMember["attempt"];
    expect(memberWord({ stepId: "s", state: "failed", stoppedBy: null, stoppedReason: null, attempt } as unknown as RunMember).reason).toBe("The query could not be run.");
  });
});

/** What is in sight, and what is behind Technical detail. */
const parts = (html: string) => {
  const text = (piece: string) => piece.replace(/<[^>]+>/g, "").replaceAll("&quot;", '"').replaceAll("&#x27;", "'").trim();
  const [before, ...behind] = html.split("<details");
  return { sight: text(before), behind: behind.map((piece) => text(piece.slice(piece.indexOf(">") + 1, piece.indexOf("</details>")))) };
};

describe("a step that is not run for what its query lacks", () => {
  const PLAIN = "There is no column called “severty” in what this query reads. Check how it is written. If you mean the text, put it in single quotes: 'severty'.";
  const member = { stepId: "s", name: "near", operation: "sql_step", ordinal: 0, state: "not_run", jobId: null, stoppedBy: "sql_error", stoppedReason: COLUMN, output: null, attempt: null } as RunMember;

  it("says so in the question before the run", () => {
    const rows: PlanRow[] = [{ id: "s", label: "SQL step", dataset: "near", current: false, changed: false, stopped: COLUMN }];
    const question = (notice: string | null) => renderToStaticMarkup(<RunConfirmDialog plan={{ kind: "run_all" } as unknown as RunPlan} from={null} rows={notice ? [] : rows} notice={notice} busy={false} onConfirm={() => {}} onClose={() => {}} />);
    const row = parts(question(null).split("</code>")[1].split("</li>")[0]);
    expect(row).toEqual({ sight: PLAIN, behind: [`Technical detail${COLUMN}`] });
    const notice = parts(question(COLUMN).split("data-plan-notice")[1].replace(/^[^>]*>/, ""));
    expect(notice).toEqual({ sight: PLAIN, behind: [`Technical detail${COLUMN}`] });
  });

  it("says so on its tile and in its panel", () => {
    expect(memberWord(member)).toMatchObject({ word: "not run", reason: PLAIN, detail: COLUMN });
    const step = { parameters: {}, proposedParameters: null, output: null, conditions: [], causes: [], missingInputs: [], latestAttempt: null };
    expect(callouts({ step, run: memberWord(member) } as unknown as NodeMember, null)).toEqual([
      { key: "run:not run", tone: "warn", head: "Not run.", body: PLAIN, detail: COLUMN },
    ]);
  });

  it("says so in the messages of the run", () => {
    const run = { id: "r", kind: "run_all", outcome: "failed", startedAt: "2026-08-25T10:00:00Z", finishedAt: "2026-08-25T10:00:09Z", members: [member] } as unknown as WorkflowRun;
    const line = composeLog([run]).find(({ stepId }) => stepId === "s")!;
    expect(parts(renderToStaticMarkup(<EngineWords text={line.text} />))).toEqual({ sight: `near not run. ${PLAIN}`, behind: [`Technical detail${COLUMN}`] });
  });
});

it("the check before a run has the database's words behind Technical detail", () => {
  const foot = (message: string) => parts(renderToStaticMarkup(<RunFoot waitingFor={null} complete gate={{ state: "refused", message }} shown={null} running={null} failure={null} form={Symbol("form")} onRun={() => {}} />)
    .split("data-dry-refusal")[1].replace(/^[^>]*>/, "").split("data-state-news")[0]);
  expect(foot(`Write a value of the kind the column holds. ${UNKNOWN}`)).toMatchObject({ sight: "Write a value of the kind the column holds.", behind: [`Technical detail${UNKNOWN}`] });
  expect(foot(UNKNOWN)).toMatchObject({ sight: `The query could not be run. ${POINTER}`, behind: [`Technical detail${UNKNOWN}`] });
  expect(foot("The distance must be more than 0.").behind).toEqual([]);
});

it("only a note that has the database's words points to them", () => {
  expect(saidOf(UNKNOWN)).toEqual({ message: "The query could not be run.", detail: UNKNOWN });
  const { message, detail: words } = saidOf(UNKNOWN);
  for (const note of [<ErrorNote key="whole" message={UNKNOWN} />, <ErrorNote key="parts" message={message} detail={words} />]) expect(renderToStaticMarkup(note)).toContain(`The query could not be run. ${POINTER}</p><details`);
  expect(renderToStaticMarkup(<ErrorNote message={message} />)).not.toContain("Technical detail");
});
