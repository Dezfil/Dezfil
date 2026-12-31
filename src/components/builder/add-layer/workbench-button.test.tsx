import { act, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountForm } from "../../testing/field-host";
import { CatalogWorkbench } from "./CatalogWorkbench";
import { PreviewRun } from "./preview-run";

/**
 * Add layer and Update layer after a run: off, with the reason beside it,
 * while the text is the one that just showed it cannot become a layer.
 */

vi.mock("./CatalogTableBrowser", () => ({ CatalogTableBrowser: () => null }));
vi.mock("next/dynamic", () => ({
  default: () => (p: { value: string; hint: string; onChange: (sql: string) => void }) => (
    <textarea value={p.value} placeholder={p.hint} onChange={(e) => p.onChange(e.target.value)} />
  ),
}));

const rows = (...types: string[]) => () =>
  Response.json({ columns: types.map((type, i) => ({ name: `c${i}`, type })), rowCount: 0, preview: [], previewTruncated: false, runtimeMs: 4 });
const refused = (status: number, code: string, extra = {}) => () =>
  Response.json({ error: { code, message: `It said ${code}.`, ...extra } }, { status });

let form: ReturnType<typeof mountForm>;
let answer: () => Response;
beforeEach(() => {
  form = mountForm();
  vi.stubGlobal("fetch", vi.fn(async () => answer()));
});
afterEach(() => {
  form.unmount();
  vi.unstubAllGlobals();
});

function Bench({ mode, start, onCommit }: { mode: "add" | "edit"; start: string; onCommit: () => void }) {
  const [draft, setDraft] = useState(start);
  const [run] = useState(() => new PreviewRun());
  return (
    <CatalogWorkbench listing={{} as never} mapId="m1" run={run} draft={draft} onDraft={setDraft} mode={mode}
      savedSql={mode === "edit" ? "SELECT 0" : undefined} busy={false} error={null} onCommit={onCommit} />
  );
}

const TEXT = "SELECT * FROM t";
const run = async () => {
  await form.press(form.all("button").find((b) => b.textContent.startsWith("Run preview"))!);
  await form.settle();
};
const reason = () => form.one("[data-commit-block]").textContent;

describe.each([["add", "Add layer"], ["edit", "Update layer"]] as const)("the button in %s", (mode, label) => {
  const commit = vi.fn();
  const face = () => ({ on: !form.button(label).disabled, beside: reason() });
  const ON = { on: true, beside: "" };
  beforeEach(async () => {
    commit.mockClear();
    answer = rows("GEOMETRY");
    await form.render(<Bench mode={mode} start={TEXT} onCommit={commit} />);
    await form.settle();
  });

  it.each([
    ["rows without a geometry column", rows("INTEGER", "VARCHAR"), "No geometry column"],
    ["the kind of a shape and a list of shapes, which are no geometry", rows("GEOMETRY_TYPE", "GEOMETRY[]"), "No geometry column"],
    ["a grammar slip", refused(400, "sql_error", { position: { line: 1, column: 8 }, queryAtFault: true }), "Fix the query first"],
    ["a column that is not there", refused(400, "sql_error", { queryAtFault: true }), "Fix the query first"],
    ["a table one may not read", refused(400, "sql_error", { queryAtFault: true }), "Fix the query first"],
  ])("goes off after %s", async (_, said, words) => {
    answer = said;
    await run();
    expect(face()).toEqual({ on: false, beside: words });
    // The reason belongs to the button for who reads with a screen reader,
    // and it is said when it comes.
    expect(form.button(label).getAttribute("aria-describedby")).toBe(form.one("[data-commit-block]").getAttribute("id"));
    expect(form.one("[data-commit-block]").getAttribute("role")).toBe("status");
    await form.press(form.button(label));
    expect(commit).not.toHaveBeenCalled();
  });

  it.each([
    ["rows with a geometry column", rows("INTEGER", "GEOMETRY('OGC:CRS84')")],
    ["a damaged file", refused(400, "sql_error")],
    ["a value in the data that is not accepted", refused(400, "sql_rejected")],
    ["a time limit", refused(408, "query_timeout")],
    ["a busy server", refused(429, "query_busy")],
    ["an answer that is not the app’s", () => new Response("<html>", { status: 502 })],
    ["no connection", () => { throw new TypeError("Failed to fetch"); }],
  ])("stays on after %s", async (_, said) => {
    answer = said;
    await run();
    expect(face()).toEqual(ON);
    expect(form.button(label).getAttribute("aria-describedby")).toBe(null);
  });

  it("is on as soon as the text differs, and off again with the same text", async () => {
    answer = rows("INTEGER");
    await run();
    await form.type(form.one("textarea"), `${TEXT} `);
    expect(face()).toEqual(ON);
    await form.type(form.one("textarea"), TEXT);
    expect(face()).toEqual({ on: false, beside: "No geometry column" });
  });

  it("stays off when the note about the query is closed", async () => {
    answer = refused(400, "sql_error", { queryAtFault: true });
    await run();
    await form.press(form.button("Dismiss"));
    expect(form.all("[role=\"alert\"]")).toHaveLength(0);
    expect(face()).toEqual({ on: false, beside: "Fix the query first" });
  });

  it("goes by the last run of the text", async () => {
    answer = refused(400, "sql_error", { queryAtFault: true });
    await run();
    answer = refused(408, "query_timeout");
    await run();
    expect(face()).toEqual(ON);
    answer = rows("GEOMETRY");
    await run();
    await form.press(form.button(label));
    expect(commit).toHaveBeenCalledTimes(1);
  });
});

it("says over the editor what a layer needs", async () => {
  await form.render(<Bench mode="add" start="" onCommit={vi.fn()} />);
  await act(async () => {});
  expect(form.one("textarea").getAttribute("placeholder")).toBe(
    "To become a layer, a result needs a geometry column with points, lines or polygons.",
  );
});
