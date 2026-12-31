import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { publishedMessage } from "@/lib/api/error-catalogue";
import { errorResponse } from "@/lib/api/errors";
import type { AccountScope } from "@/lib/auth/scope";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { LOST_GEOMETRY_COPY } from "@/lib/layer-copy";
import { layerBytesRefusal, renderCapRefusal, tilerUnavailable } from "@/lib/layer-render-copy";
import { closeMetadataDb } from "@/lib/metadata/db";
import { inspectStyle } from "@/lib/net/inspect-style";
import { compileOperation } from "@/lib/operations/compile";
import { takenName } from "@/lib/operations/setting-refusal";
import { settingsProblem } from "@/lib/operations/settings-problem";
import { executeQuery } from "@/lib/query/execute";
import { testAccountScope } from "@/lib/test-support/accounts";
import { readApiFailure } from "./api";
import { layerFailureCopy } from "./builder/layer-failure";
import { LayerList } from "./builder/LayerList";
import { ErrorNote } from "./ui/ErrorNote";
import { notRemoved } from "./workflow-canvas/refused-change";

/**
 * What the app says of a failure, and what it says to do about it.
 *
 * Each row makes its failure the way a person does, takes the answer down the
 * road the screens take it, and reads the note that stands there: the words in
 * sight, which are a sentence and a next step, and the database's own words,
 * which are under Technical detail. The rows are the contract: a message that
 * changes, changes here.
 */
const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string;
let ada: AccountScope;
beforeAll(async () => {
  directory = await mkdtemp(path.join(initialDir, "failure-table-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory);
  closeMetadataDb(); resetQueryInstance();
  ada = testAccountScope(undefined, "ada");
  for (const [name, text] of [
    ["collisions", "id,severity,day,lon,lat\n1,minor,2025-03-01,13.4,52.5\n2,serious,2025-03-02,13.5,52.6\n"],
    ["districts", "id,name,lon,lat\n1,Mitte,13.4,52.5\n"],
  ]) {
    const file = path.join(directory, `${name}.csv`);
    await writeFile(file, text);
    await ingestFile(ada, file, `${name}.csv`);
  }
});
afterAll(async () => { closeMetadataDb(); resetQueryInstance(); vi.unstubAllEnvs(); await rm(directory, { recursive: true, force: true }); });

const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** A message as a note shows it: in sight, and behind the disclosure. */
export function noted(message: string): { says: string; detail: string | null } {
  const html = renderToStaticMarkup(<ErrorNote message={message} />);
  const detail = /<details[\s\S]*<\/details>/.exec(html)?.[0] ?? "";
  return { says: text(html.replace(detail, "")).trim(), detail: detail ? text(detail).replace(/^Technical detail/, "") : null };
}

/** A refusal as a screen gets it: out of the answer, through the one reader. */
async function said(work: () => Promise<unknown>) {
  const error = await work().then(() => { throw new Error("expected a refusal"); }, (reason: unknown) => reason);
  return noted((await readApiFailure(errorResponse(error))).message);
}
const query = (sql: string) => () => said(() => executeQuery(ada, sql));

/** The failure, how it comes about, what is wrong, what helps, and how the
 * machine's own words begin, where it had any. */
type Row = [failure: string, make: () => Promise<{ says: string; detail: string | null }>, wrong: string, helps: string, engine: string];

const SQL: Row[] = [
  ["a misspelled column", query("SELECT severty FROM collisions"),
    "There is no column called “severty” in what this query reads.", "Did you mean “severity”?", 'Binder Error: Referenced column "severty" not found'],
  ["a misspelled column of one table", query("SELECT c.severty FROM collisions c"),
    "“c” has no column called “severty”.", "Did you mean “severity”?", 'Binder Error: Values list "c" does not have a column named "severty"'],
  ["a text without its single quotes", query('SELECT * FROM collisions WHERE severity = "fatal"'),
    "There is no column called “fatal” in what this query reads.", "Check how it is written. If you mean the text, put it in single quotes: 'fatal'.", 'Binder Error: Referenced column "fatal" not found'],
  ["a column with nothing to read it from", query("SELECT severity"),
    "There is no column called “severity”, because the query reads no table.", "Add FROM and the name of a table.", 'Binder Error: Referenced column "severity"'],
  ["a column that both tables have", query("SELECT id FROM collisions JOIN districts ON true"),
    "More than one table here has a column called “id”.", "Write the table’s name and a point before it.", 'Binder Error: Ambiguous reference to column name "id"'],
  ["a table's name that the query does not read", query("SELECT districts.name FROM collisions"),
    "The query uses “districts”, but does not read a table with that name.", "Add it after FROM or JOIN, or check how it is written.", 'Binder Error: Referenced table "districts" not found!'],
  ["a column that is neither grouped nor summarized", query("SELECT day, severity FROM collisions GROUP BY day"),
    "The query puts rows into groups, but “severity” has a value for each row.", "Add it to GROUP BY, or summarize it, for example with count(severity).", 'Binder Error: column "severity" must appear in the GROUP BY clause'],
  ["a summary in WHERE", query("SELECT day FROM collisions WHERE max(id) > 1 GROUP BY day"),
    "WHERE looks at one row at a time, so it cannot use a summary such as count() or max().", "Put that condition after GROUP BY, with HAVING.", "Binder Error: WHERE clause cannot contain aggregates!"],
  ["two kinds of value compared", query("SELECT * FROM collisions WHERE severity > 5"),
    "The query compares text with a whole number.", "Compare values of the same kind, or change one of them with CAST.", "Binder Error: Cannot compare values of type VARCHAR"],
  ["a function that is not there", query("SELECT nofunction(id) FROM collisions"),
    "There is no function called “nofunction”.", "Check how it is written.", "Catalog Error: Scalar Function with name nofunction does not exist!"],
  ["a function given the wrong kind of value", query("SELECT sum(severity) FROM collisions"),
    "“sum” does not work with text.", "Give it another column, or change the kind of the values with CAST.", "Binder Error: No function matches the given name and argument types 'sum(VARCHAR)'"],
  ["a mistake in how the SQL is written", query("SELECT * FORM collisions"),
    "The query cannot be read at “collisions”.", "Look there and just before it for a misspelled word, or for something that is missing.", 'syntax error at or near "collisions"'],
  ["an SQL text that stops in the middle", query("SELECT * FROM collisions WHERE"),
    "The query cannot be read at “WHERE”.", "Look there and just before it for a misspelled word, or for something that is missing.", 'syntax error at or near "WHERE"'],
  ["a text that is no number", query("SELECT severity::INTEGER FROM collisions"),
    "“minor” cannot be read as a whole number.", "Change or leave out such values. TRY_CAST in the place of CAST leaves them empty.", "Conversion Error: Could not convert string 'minor' to INT32"],
  ["a text that is no date", query("SELECT * FROM collisions WHERE day > 'yesterday'"),
    "“yesterday” cannot be read as a date.", "Write it like 2026-12-31.", "Conversion Error: invalid date field format"],
  ["a failure the app has no words for", query("SELECT error('Something of its own') FROM collisions"),
    "The query could not be run.", "Technical detail has the database’s own words for it.", "Invalid Input Error: Something of its own"],
];

const nothing = () => {};
const NOTHING = { renders: {}, selectedId: null, onSelect: nothing, onToggle: nothing, onDelete: nothing, onDuplicate: nothing, onRename: nothing, onFit: nothing,
  onEditSource: nothing, onReorder: nothing, stylePanel: () => null, layerDataDownloads: { start: () => true, active: () => false } };
/** A layer that cannot be drawn, as the person who made it reads it. */
const layer = (code: string, message: string) => async () => {
  const { message: says, detail } = layerFailureCopy({ code, message }, "author");
  return { says, detail };
};
const MAPS: Row[] = [
  ["more icons than one layer draws", layer("render_cap_exceeded", renderCapRefusal({ aggregated: false, od: false, vizType: "icon" }, 31_412, 10_000)),
    "This layer has 31,412 points, more than the 10,000 that can be drawn as icons.", "Filter it, or draw it as hex bins or a grid.", ""],
  ["more cells than one layer draws", layer("render_cap_exceeded", renderCapRefusal({ aggregated: true, od: false, vizType: "hexbin" }, 31_412, 10_000)),
    "This layer has 31,412 cells, more than the 10,000 that one layer can draw.", "Choose a larger cell size.", ""],
  ["more data than one layer draws", layer("render_cap_exceeded", layerBytesRefusal(50 * 1024 * 1024)),
    "This layer has more data than the 50 MB that one layer can draw.", "Filter or summarize it, or raise DEZFIL_RENDER_CAP_BYTES and restart.", ""],
  ["a server that cannot make tiles", layer("tiler_unavailable", tilerUnavailable(31_412)),
    "This layer has 31,412 features, more than can be drawn at once, and this server cannot split it into parts.", "Filter it, or install the tile builder (tippecanoe).", ""],
  ["tiles that were not made", layer("tile_build_failed", "tippecanoe exited with code 1"),
    "The layer could not be prepared for the map.", "Technical detail says why.", "tippecanoe exited with code 1"],
  ["a table that is gone", layer("table_missing", 'The table "trips" does not exist.'),
    "The table “trips” is gone.", "Import it again under this name, or change the layer’s query.", ""],
  ["a table that lost its points", layer("invalid_request", LOST_GEOMETRY_COPY),
    "This layer has nothing to draw any more: its query returns no geometry.",
    "If its table still has coordinates, open the table in Data and use Set geometry. Otherwise change the layer’s query.", ""],
  ["a map without layers", async () => ({ says: text(renderToStaticMarkup(<LayerList layers={[]} {...NOTHING} />)), detail: null }),
    "No layers yet.", "Click Add layer to put a table on the map.", ""],
];

/** A setting of a tool, before the run and in the question about it. */
const setting = (operation: string, settings: Record<string, unknown>) => async () => {
  const refusal = settingsProblem(operation, settings);
  if (!refusal) throw new Error("expected a refusal");
  return noted((await readApiFailure(errorResponse(refusal))).message);
};
/** What a tool says once it has read its table: in its panel, for its preview. */
const tool = (operation: string, settings: Record<string, unknown>) => () => said(() => compileOperation(ada, operation, { name: "result", ...settings }));
const TOOLS: Row[] = [
  ["a tool without its second table", setting("union", { left: "collisions", name: "both" }), "", "Choose the second table.", ""],
  ["a tool without its distance", setting("buffer", { input: "collisions", name: "near" }), "", "Choose a distance.", ""],
  ["a tool without anything to measure", setting("measure_columns", { input: "districts", name: "sizes" }), "", "Choose what to measure.", ""],
  ["a distance that is none", setting("buffer", { input: "collisions", distance: -5, name: "near" }), "", "The distance must be a number of metres, more than 0.", ""],
  ["a tool whose table is gone", tool("buffer", { input: "trips", distance: 5 }),
    'The table "trips" is not available. It may have been deleted or renamed, or it is not shared with you.', "Choose another one.", ""],
  ["a result under a name that is taken", async () => ({ says: takenName("districts"), detail: null }),
    'A table named "districts" already exists.', "Choose another name.", ""],
];

const address = (url: string) => async () => {
  const seen = await inspectStyle(url);
  return { says: "detail" in seen ? seen.detail : "", detail: null };
};
const ANSWERS: Row[] = [
  ["an address this server does not open", address("http://127.0.0.1:1/style.json"),
    "This server does not open private or internal addresses, and this is one.", "To allow it, name it in DEZFIL_EGRESS_ALLOWLIST and restart.", ""],
  ["a node that was not removed", async () => ({ says: notRemoved("Join by key", { message: publishedMessage("stale_revision") }), detail: null }),
    "Join by key was not removed. There is a newer version of this workflow.", "Reload it first.", ""],
  ["a workflow that changed after the question about its run", async () => ({ says: publishedMessage("plan_changed"), detail: null }),
    "The workflow or one of its tables changed since this run was confirmed, so nothing started.", "Check what will run now, then confirm again.", ""],
];

describe("the words for a failure", () => {
  it.each([...SQL, ...MAPS, ...TOOLS, ...ANSWERS])("%s", async (_, make, wrong, helps, engine) => {
    const { says, detail } = await make();
    expect(says).toBe([wrong, helps].filter(Boolean).join(" "));
    expect(detail ?? "").toContain(engine);
    // What the machine said is there, and is under Technical detail alone.
    expect(detail === null).toBe(engine === "");
    // In sight there is nothing of the machine, and no dash that breaks a sentence.
    expect(says).not.toMatch(/ Error:|INT32|VARCHAR|BIGINT|—/);
  });
});
