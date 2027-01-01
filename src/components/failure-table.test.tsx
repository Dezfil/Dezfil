import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse } from "@/lib/api/errors";
import type { AccountScope } from "@/lib/auth/scope";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { renderLayer } from "@/lib/layer-render";
import { createLayer, requireLayer, updateLayer } from "@/lib/layer-service";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { removeStep, renameRecipe } from "@/lib/metadata/owned-recipes";
import { addStep, createRecipe } from "@/lib/metadata/recipes";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import type { TableSource } from "@/lib/metadata/tables";
import { inspectStyle } from "@/lib/net/inspect-style";
import { compileOperation } from "@/lib/operations/compile";
import { refuseTakenName } from "@/lib/operations/run-admission";
import { requireRunBasis } from "@/lib/operations/run-basis";
import { settingsProblem } from "@/lib/operations/settings-problem";
import { executeQuery } from "@/lib/query/execute";
import { removeTable } from "@/lib/table-service";
import { testAccountScope } from "@/lib/test-support/accounts";
import { shareProject } from "@/lib/test-support/sharing";
import { privateTileAccess } from "@/lib/tiles/access";
import { resetTileBuilds, tileBuildsSettled } from "@/lib/tiles/build";
import { defaultViz, type LayerViz } from "@/lib/viz";
import { readApiFailure } from "./api";
import { layerFailureCopy } from "./builder/layer-failure";
import { LayerList } from "./builder/LayerList";
import { ErrorNote } from "./ui/ErrorNote";
import { notRemoved } from "./workflow-canvas/refused-change";

/**
 * What the app says of a failure, and what it says to do about it.
 *
 * Each row makes its failure the way a person does and lets the server answer
 * it: no row brings the answer along. It takes that answer down the road the
 * screens take it, and reads the note that stands there: the words in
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
  closeMetadataDb(); resetQueryInstance(); resetTileBuilds();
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
  ["a text whose quote is not closed", query("SELECT * FROM collisions WHERE severity = 'minor"),
    "A quote in the query is opened and never closed.", "Add the quote where the text or the name ends.", "unterminated string literal"],
  ["a name whose quote is not closed", query('SELECT "severity FROM collisions'),
    "A quote in the query is opened and never closed.", "Add the quote where the text or the name ends.", "unterminated quoted identifier"],
  ["a text that holds only a comment", query("-- SELECT * FROM collisions"),
    "There is no query here yet, only a comment or nothing.", "Write one that starts with SELECT.", ""],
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
/** A layer that the server cannot draw, as the person who made it reads it.
 * A layer over the limits of `server` that can be split is prepared first,
 * and `meanwhile` something happens to what it reads. */
const layer = (sql: string, type: LayerViz["type"] = "points", server: Record<string, string> = {}, meanwhile?: () => Promise<unknown>) => async () => {
  const map = createMap(ada, "Failures");
  const now = () => ({ expectedRevision: readDocumentRevision({ kind: "map", id: map.id })!.editRevision });
  const { id } = await createLayer(ada, map.id, { name: "Layer", sql }, now());
  await updateLayer(ada, id, { viz: defaultViz(type) }, now());
  await meanwhile?.();
  try {
    for (const [name, value] of Object.entries(server)) vi.stubEnv(name, value);
    const draw = () => renderLayer(ada, requireLayer(ada, id), undefined, { tileAccess: privateTileAccess(ada, id) });
    if ((await draw()).tiles?.state === "building") await tileBuildsSettled();
    const { ok, error } = await draw();
    if (ok) throw new Error("expected a layer that cannot be drawn");
    const { message: says, detail } = layerFailureCopy(error!, "author");
    return { says, detail };
  } finally { for (const name of Object.keys(server)) vi.stubEnv(name, undefined); }
};
/** Points a tenth of a degree apart. */
const points = (count: number) => `SELECT range AS id, ST_Point(range % 200 / 10.0, range // 200 / 10.0) AS geometry FROM range(${count})`;
/** A tile builder that says its version and then does as `does` says. */
const builder = (does: string) => {
  const program = path.join(directory, `builder-${randomUUID()}`);
  writeFileSync(program, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "tippecanoe v0.0-test" >&2; exit 0; fi\n${does}\n`, { mode: 0o755 });
  return program;
};
const bring = async (name: string, rows: string, scope = ada) => {
  const file = path.join(directory, `${name}.csv`);
  await writeFile(file, rows);
  await ingestFile(scope, file, `${name}.csv`);
};
const from = (name: string, source: TableSource) => metadataDb().prepare("UPDATE data_tables SET source = ? WHERE name = ?").run(source, name);
const MAPS: Row[] = [
  ["more icons than one layer draws", layer(points(3_142), "icon", { DEZFIL_RENDER_CAP_FEATURES: "1000" }),
    "This layer has 3,142 points, more than the 1,000 that can be drawn as icons.", "Filter it, or draw it as hex bins or a grid.", ""],
  ["more cells than one layer draws", layer(points(3_142), "hexbin", { DEZFIL_RENDER_CAP_FEATURES: "1000" }),
    "This layer has 3,142 cells, more than the 1,000 that one layer can draw.", "Choose a larger cell size.", ""],
  ["more data than one layer draws", layer(points(3_142), "icon", { DEZFIL_RENDER_CAP_BYTES: String(100 * 1024) }),
    "This layer has more data than the 100 KB that one layer can draw.", "Filter or summarize it, or raise DEZFIL_RENDER_CAP_BYTES and restart.", ""],
  ["a server that cannot make tiles", layer(points(3_142), "points", { DEZFIL_RENDER_CAP_FEATURES: "1000", DEZFIL_TIPPECANOE: "/nonexistent/tippecanoe" }),
    "This layer has 3,142 features, more than can be drawn at once, and this server cannot split it into parts.", "Filter it, or install the tile builder (tippecanoe).", ""],
  ["tiles that were not made", async () => layer(points(3_142), "points", { DEZFIL_RENDER_CAP_FEATURES: "1000", DEZFIL_TIPPECANOE: builder("echo 'cannot read the input' >&2; exit 1") })(),
    "The layer could not be prepared for the map.", "Technical detail says why.", "cannot read the input"],
  ["tiles that take too long to make", async () => layer(points(3_142), "points", { DEZFIL_RENDER_CAP_FEATURES: "1000", DEZFIL_TIPPECANOE: builder("exec sleep 30"), DEZFIL_TILE_BUILD_TIMEOUT_S: "1" })(),
    "Preparing this layer for the map took longer than 1 second.", "Filter it, or raise DEZFIL_TILE_BUILD_TIMEOUT_S.", ""],
  ["a layer whose rows take too long to read for its tiles", layer(points(3_000_000), "points", { DEZFIL_TILE_BUILD_TIMEOUT_S: "0.5" }),
    "Preparing this layer for the map took longer than 1 second.", "Filter it, or raise DEZFIL_TILE_BUILD_TIMEOUT_S.", ""],
  ["a table that is gone", async () => { await bring("trips", "id,lon,lat\n1,13.4,52.5\n"); return layer("SELECT * FROM trips", "points", {}, () => removeTable(ada, "trips"))(); },
    "The table “trips” is gone.", "Import it again under this name, or change the layer’s query.", ""],
  ["a table that lost its points", async () => {
    await bring("stops", "id,lon,lat\n1,13.4,52.5\n");
    return layer("SELECT * FROM stops", "points", {}, async () => { await removeTable(ada, "stops"); await bring("stops", "id,name\n1,Mitte\n"); })();
  },
    "This layer has nothing to draw any more: its query returns no geometry.",
    "If its table still has coordinates, open the table in Data and use Set geometry. Otherwise change the layer’s query.", ""],
  ["a table without points that a tool made", async () => {
    await bring("made", "id,lon,lat\n1,13.4,52.5\n");
    return layer("SELECT * FROM made", "points", {}, async () => { await removeTable(ada, "made"); await bring("made", "id,name\n1,Mitte\n"); from("made", "operation"); })();
  },
    "This layer has nothing to draw any more: its query returns no geometry.", "Change the layer’s query.", ""],
  ["a query that leaves the points out", async () => {
    await bring("spots", "id,lon,lat\n1,13.4,52.5\n");
    return layer("SELECT * FROM spots", "points", {}, async () => metadataDb().prepare("UPDATE layers SET sql = 'SELECT id FROM spots' WHERE sql = 'SELECT * FROM spots'").run())();
  },
    "This layer has nothing to draw any more: its query returns no geometry.", "Change the layer’s query.", ""],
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
const PLACES = { left: "collisions", right: "plain", carry: [{ aggregate: "count" }] };
const TOOLS: Row[] = [
  ["a tool without its second table", setting("union", { left: "collisions", name: "both" }), "", "Choose the second table.", ""],
  ["a tool without its distance", setting("buffer", { input: "collisions", name: "near" }), "", "Choose a distance.", ""],
  ["a tool without anything to measure", setting("measure_columns", { input: "districts", name: "sizes" }), "", "Choose what to measure.", ""],
  ["a distance that is none", setting("buffer", { input: "collisions", distance: -5, name: "near" }), "", "The distance must be a number of metres, more than 0.", ""],
  ["a match by place with a table of one's own that has no points", async () => { await bring("plain", "id,name\n1,Mitte\n"); return tool("spatial_join", PLACES)(); },
    '"plain" has no geometry, so nothing can be matched by its place.', "Choose another table, or use Set geometry on its page.", ""],
  ["the same with a table that a tool made", async () => { await bring("plain_made", "id,name\n1,Mitte\n"); from("plain_made", "operation"); return tool("spatial_join", { ...PLACES, right: "plain_made" })(); },
    '"plain_made" has no geometry, so nothing can be matched by its place.', "Choose another table.", ""],
  ["the same with somebody else's table", async () => {
    const bea = testAccountScope(undefined, "bea"); await bring("theirs", "id,name\n1,Mitte\n", bea);
    const { id } = metadataDb().prepare("SELECT id FROM data_tables WHERE name = 'theirs'").get() as { id: string };
    shareProject("bea", "P", [["ada", "editor"]], [id]);
    return tool("spatial_join", { ...PLACES, right: "bea.theirs" })();
  },
    '"theirs" has no geometry, so nothing can be matched by its place.', "Choose another table.", ""],
  ["a tool whose table is gone", tool("buffer", { input: "trips", distance: 5 }),
    'The table "trips" is not available. It may have been deleted or renamed, or it is not shared with you.', "Choose another one.", ""],
  ["a result under a name that is taken", () => said(async () => refuseTakenName(ada, "districts")),
    'A table named "districts" already exists.', "Choose another name.", ""],
];

const address = (url: string) => async () => {
  const seen = await inspectStyle(url);
  return { says: "detail" in seen ? seen.detail : "", detail: null };
};
const ANSWERS: Row[] = [
  ["an address this server does not open", address("http://127.0.0.1:1/style.json"),
    "This server does not open private or internal addresses, and this is one or leads to one.", "An admin can allow it: DEZFIL_EGRESS_ALLOWLIST.", ""],
  ["a node that was not removed", async () => {
    const step = addStep(createRecipe(ada, "Nightly").id, { operation: "sql_step", parameters: { sql: "SELECT 1 AS v", name: "one" } });
    const older = readDocumentRevision({ kind: "workflow", id: step.recipeId })!.editRevision;
    renameRecipe(ada, step.recipeId, "Every night", metadataDb(), { expectedRevision: older });
    const { says, detail } = await said(async () => removeStep(ada, step.id, metadataDb(), { expectedRevision: older }));
    return { says: notRemoved("Join by key", { message: says }), detail };
  },
    "Join by key was not removed. There is a newer version of this workflow.", "Reload it first.", ""],
  ["a workflow that changed after the question about its run", () => said(async () => requireRunBasis(createRecipe(ada, "Nightly").id, "an older one", undefined, metadataDb())),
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
