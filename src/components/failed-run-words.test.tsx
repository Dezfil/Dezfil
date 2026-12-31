import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saidOf } from "@/lib/query/plain-engine";
import type { TableInspection, TableListing } from "./api";
import { ExceptionStrip } from "./builder/ExceptionStrip";
import type { RecipeSummary } from "./builder/drawer/recipe-model";
import { publishRecipeNotes } from "./builder/drawer/recipe-notes";
import { TableOrigin } from "./table-page/TableOrigin";
import { installDomHost, type HostElement } from "./testing/dom-host";
import { ErrorNote } from "./ui/ErrorNote";
import { memberWord, type RunMember } from "./workflow-canvas/run-overlay";

/**
 * A run that failed is told of in a line, on a card and on the canvas, where
 * no note stands. The database's own words are there wherever the app has no
 * better ones, and nothing points to them where they are not.
 */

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

it("only a note that has the database's words points to them", () => {
  expect(saidOf(UNKNOWN)).toEqual({ message: "The query could not be run.", detail: UNKNOWN });
  const { message, detail: words } = saidOf(UNKNOWN);
  for (const note of [<ErrorNote key="whole" message={UNKNOWN} />, <ErrorNote key="parts" message={message} detail={words} />]) expect(renderToStaticMarkup(note)).toContain(`The query could not be run. ${POINTER}</p><details`);
  expect(renderToStaticMarkup(<ErrorNote message={message} />)).not.toContain("Technical detail");
});
