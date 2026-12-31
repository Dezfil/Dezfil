import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse } from "@/lib/api/errors";
import { closestNames, wrongLetters } from "@/lib/closest-name";
import type { AccountScope } from "@/lib/auth/scope";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { createLayer, renderLayer } from "@/lib/layer-service";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb } from "@/lib/metadata/db";
import type { DataTable } from "@/lib/metadata/tables";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { testAccountScope } from "@/lib/test-support/accounts";
import { shareProject } from "@/lib/test-support/sharing";
import { closestColumns } from "./engine-message";
import { executeQuery } from "./execute";

/**
 * The name that was likely meant for a misspelled column, and who is told it.
 *
 * Ada owns `clinics`, which is in a project that Bob may read, and `patients`,
 * which nobody else may. Bob has a `patients` of his own. A column of Ada's
 * hidden table has a name that nothing else has.
 */
const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string;
let ada: AccountScope, bob: AccountScope;
let tables: Record<string, DataTable>;
beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "closest-columns-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory);
  closeMetadataDb(); resetQueryInstance();
  ada = testAccountScope(undefined, "ada"); bob = testAccountScope(undefined, "bob");
  tables = {};
  for (const [owner, name, header] of [
    ["ada", "clinics", "district,beds,lon,lat"], ["ada", "patients", "diagnosis,insurer,lon,lat"], ["bob", "patients", "district,visits,lon,lat"],
  ] as const) {
    const file = path.join(directory, `${owner}-${name}.csv`);
    await writeFile(file, `${header}\na,1,13.4,52.5\n`);
    tables[`${owner}.${name}`] = await ingestFile(owner === "ada" ? ada : bob, file, `${name}.csv`);
  }
  shareProject("ada", "P", [["bob", "editor"]], [tables["ada.clinics"].id]);
});
afterEach(async () => { closeMetadataDb(); resetQueryInstance(); vi.unstubAllEnvs(); await rm(directory, { recursive: true, force: true }); });

/** The whole answer to a refused query, as it leaves the server. */
async function refusal(work: () => Promise<unknown>) {
  const error = await work().then(() => null, (reason: unknown) => reason);
  expect(error, "expected a refusal").not.toBeNull();
  return (await errorResponse(error).json()).error as { code: string; message: string; closestNames?: string[] };
}

describe("the column that was likely meant", () => {
  it("is named to whoever may read the table, beside the engine's words, which name none", async () => {
    const own = await refusal(() => executeQuery(ada, "SELECT diagnossis FROM patients"));
    expect(own).toMatchObject({ code: "sql_error", queryAtFault: true, closestNames: ["diagnosis"] });
    expect(own.message).toBe('Binder Error: Referenced column "diagnossis" not found in FROM clause!');
    expect((await refusal(() => executeQuery(bob, "SELECT distrct FROM ada.clinics"))).closestNames).toEqual(["district"]);
  });

  it("is named too where the query calls the table by another name, out of that table alone", async () => {
    const closest = async (sql: string) => (await refusal(() => executeQuery(ada, sql))).closestNames;
    expect(await closest("SELECT p.diagnossis FROM patients p")).toEqual(["diagnosis"]);
    expect(await closest('SELECT 1,\n  p . "diagnossis", c.bedz\nFROM patients p JOIN clinics c ON true')).toEqual(["diagnosis"]);
    // The other table has a column of nearly that name, and `c` has none.
    expect(await closest("SELECT c.diagnossis FROM patients p JOIN clinics c ON true")).toBeUndefined();
    expect(await closest("SELECT p.nothing_like_it FROM patients p")).toBeUndefined();
  });

  it("is never a column of a table the person may not see, in no part of the answer", async () => {
    // The same letters as Ada's hidden column, asked of everything Bob may read.
    for (const sql of [
      "SELECT diagnossis FROM patients",
      "SELECT diagnossis FROM ada.clinics",
      "SELECT p.diagnossis FROM patients p JOIN ada.clinics c ON true",
      "SELECT diagnossis",
      "SELECT ada.patients.diagnossis FROM ada.clinics",
      "SELECT diagnossis FROM ada.patients",
    ]) {
      const answer = await refusal(() => executeQuery(bob, sql));
      expect(answer.closestNames, sql).toBeUndefined();
      expect(JSON.stringify(answer), sql).not.toMatch(/diagnosis|insurer/);
    }
  });

  it("goes only with the answer to who wrote the query, not with what a layer keeps for others", async () => {
    const map = createMap(ada, "Survey");
    const revision = () => readDocumentRevision({ kind: "map", id: map.id })?.editRevision;
    expect(await refusal(() => createLayer(ada, map.id, { name: "Clinics", sql: "SELECT distrct, geometry FROM clinics" }, { expectedRevision: revision() })))
      .toMatchObject({ code: "sql_error", closestNames: ["district"] });
    const layer = await createLayer(ada, map.id, { name: "Clinics", sql: "SELECT * FROM clinics" }, { expectedRevision: revision() });
    const drawn = await renderLayer(ada, { ...layer, sql: "SELECT distrct, geometry FROM clinics" });
    expect(drawn).toMatchObject({ ok: false, error: { code: "sql_error" } });
    expect(JSON.stringify(drawn.error)).not.toContain("district");
  });

  it("is none where nothing is near, and never a name of this app's own", () => {
    const missing = (offered: string) => new Error(`Binder Error: Referenced column "severty" not found in FROM clause!\nCandidate bindings: ${offered}`);
    expect(closestColumns(missing('"severity", "bez"'))).toEqual(["severity"]);
    expect(closestColumns(missing('"bez", "id"'))).toEqual([]);
    expect(closestColumns(missing('"__dezfil_severty"'))).toEqual([]);
    expect(closestColumns(new Error('Binder Error: Table "c" does not have a column named "severty"\n\nCandidate bindings: : "severity"'))).toEqual(["severity"]);
    expect(closestColumns(new Error("Binder Error: WHERE clause cannot contain aggregates!"))).toEqual([]);
  });
});

describe("names that are close", () => {
  it("counts wrong letters", () => {
    const pairs: [string, string, number][] = [["roads", "roads", 0], ["raods", "roads", 1], ["rods", "roads", 1], ["colisions", "collisions", 1], ["", "abc", 3], ["abc", "xyz", 3]];
    for (const [a, b, n] of pairs) expect(wrongLetters(a, b), `${a} ${b}`).toBe(n);
  });

  it("offers the nearest, at most two, and none where many are as near", () => {
    expect(closestNames("severty", ["id", "severity", "Severty_2"])).toEqual(["severity"]);
    expect(closestNames("nam", ["name", "id"])).toEqual([]);
    expect(closestNames("lenght", ["length", "height"])).toEqual(["length"]);
    expect(closestNames("value_x", ["value_1", "value_2"])).toEqual(["value_1", "value_2"]);
    expect(closestNames("value_x", ["value_1", "value_2", "value_3"])).toEqual([]);
    // Only the capitals differ: SQL would have found it, a quoted name does not.
    expect(closestNames("Grösse", ["grösse"])).toEqual(["grösse"]);
  });
});
