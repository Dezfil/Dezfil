import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MIGRATIONS, open } from "./db";
import { IDENTITIES_MIGRATION, rebuildIdentities } from "./migrations-identities";
import { allocateSqlNames, type SqlNameIdentity } from "./sql-names";
import { filingChanges, filingReceipt, readFilingReceipt } from "./filing-receipt";
import * as projects from "./projects";
import { testAccountScope } from "@/lib/test-support/accounts";

/**
 * How often a thing's place in a project has changed. The count is the
 * store's own, so no road that files or unfiles can forget it, and it moves
 * with the place alone: a map's edits leave it, and a move there and back
 * does not bring an earlier value back.
 */
let db: Database.Database;
const now = "2026-01-01T00:00:00.000Z";
beforeEach(() => {
  db = open(":memory:");
  testAccountScope(db, "ada");
  db.exec(`INSERT INTO projects (id, name, created_at, updated_at, owner_id) VALUES ('P', 'Survey', '${now}', '${now}', 'ada'), ('Q', 'Other', '${now}', '${now}', 'ada');
    INSERT INTO maps (id, name, created_at, updated_at, owner_id, project_id) VALUES ('M', 'Map', '${now}', '${now}', 'ada', 'P');
    INSERT INTO recipes (id, name, origin, created_at, updated_at, owner_id, project_id) VALUES ('W', 'Flow', 'workflow', '${now}', '${now}', 'ada', 'P');
    INSERT INTO data_tables (id, name, format, file, row_count, created_at, owner_id) VALUES ('D', 'roads', 'geoparquet', 'tables/d.parquet', 1, '${now}', 'ada');
    INSERT INTO project_datasets VALUES ('P', 'D', '${now}'), ('Q', 'D', '${now}');`);
});
afterEach(() => db.close());
const map = () => filingChanges("map", "M", "P", db);
const workflow = () => filingChanges("workflow", "W", "P", db);
const dataset = (project = "P") => filingChanges("dataset", "D", project, db);

describe("a map's and a workflow's place", () => {
  it("counts every change of place, and a move there and back twice", () => {
    const [m, w] = [map(), workflow()];
    projects.fileMap("M", null, db); projects.fileRecipe("W", null, db);
    expect([map(), workflow()]).toEqual([m + 1, w + 1]);
    projects.fileMap("M", "P", db); projects.fileRecipe("W", "P", db);
    expect([map(), workflow()]).toEqual([m + 2, w + 2]);
    projects.fileMap("M", "Q", db);
    expect(map()).toBe(m + 3);
  });

  it("does not count an edit, a change of owner or filing it where it is", () => {
    const [m, w] = [map(), workflow()];
    projects.fileMap("M", "P", db); projects.fileRecipe("W", "P", db);
    for (const table of ["maps", "recipes"]) db.exec(`UPDATE ${table} SET name = 'Renamed', edit_revision = 'x', project_id = project_id`);
    expect([map(), workflow()]).toEqual([m, w]);
  });

  it("counts the unfiling a deleted project leaves", () => {
    const [m, w] = [map(), workflow()];
    projects.deleteProject("P", db);
    expect(db.prepare("SELECT project_id FROM maps WHERE id = 'M'").get()).toEqual({ project_id: null });
    expect([map(), workflow()]).toEqual([m + 1, w + 1]);
  });
});

describe("a dataset's place in one project", () => {
  it("is counted for each project apart", () => {
    const [p, q] = [dataset("P"), dataset("Q")];
    projects.changeMembers("P", { removeTables: ["D"] }, db);
    expect([dataset("P"), dataset("Q")]).toEqual([p + 1, q]);
    projects.changeMembers("P", { addTables: ["D"] }, db);
    projects.changeMembers("P", { addTables: ["D"] }, db);
    expect([dataset("P"), dataset("Q")]).toEqual([p + 2, q]);
  });

  it("goes with the project and with the dataset, which both can still be deleted", () => {
    projects.changeMembers("P", { removeTables: ["D"] }, db);
    projects.deleteProject("Q", db);
    expect(db.prepare("SELECT project_id FROM dataset_filing_changes").all()).toEqual([{ project_id: "P" }]);
    projects.changeMembers("P", { addTables: ["D"] }, db);
    db.prepare("DELETE FROM data_tables WHERE id = 'D'").run();
    expect(db.prepare("SELECT * FROM dataset_filing_changes").all()).toEqual([]);
    expect(db.pragma("foreign_key_check")).toEqual([]);
  });
});

describe("the receipt of a removal", () => {
  it("says which place it was and how often that had changed", () => {
    projects.fileMap("M", null, db);
    const receipt = filingReceipt({ kind: "map", id: "M", projectId: "P" }, db);
    expect(readFilingReceipt(receipt)).toEqual({ kind: "map", id: "M", projectId: "P", changes: map() });
    projects.changeMembers("P", { removeTables: ["D"] }, db);
    expect(readFilingReceipt(filingReceipt({ kind: "dataset", id: "D", projectId: "P" }, db)))
      .toEqual({ kind: "dataset", id: "D", projectId: "P", changes: dataset() });
  });

  it.each([undefined, null, 7, "", "receipt", "%%%", Buffer.from("{}").toString("base64url"), Buffer.from('["layer","M","P",1]').toString("base64url"),
    Buffer.from('["map","M","P",-1]').toString("base64url"), Buffer.from('["map","M","P",1,"more"]').toString("base64url"), Buffer.from('["map","","P",1]').toString("base64url")])(
    "refuses %s as no receipt", (value) => {
      expect(() => readFilingReceipt(value)).toThrow(expect.objectContaining({ code: "invalid_request", status: 400 }));
    });
});

it("starts an older store's filings at nothing changed, and counts from there", () => {
  const directory = mkdtempSync(path.join(process.env.DEZFIL_DATA_DIR!, "filing-changes-"));
  const file = path.join(directory, "metadata.sqlite");
  const entry = MIGRATIONS.findIndex((sql) => sql.includes("CREATE TABLE dataset_filing_changes"));
  try {
    const old = new Database(file);
    old.pragma("foreign_keys = ON");
    old.function("allocate_sql_names", (input: unknown) => JSON.stringify(allocateSqlNames(JSON.parse(String(input)) as SqlNameIdentity[])));
    for (let version = 0; version < entry; version++) {
      if (MIGRATIONS[version] === IDENTITIES_MIGRATION) { rebuildIdentities(old, MIGRATIONS[version], version + 1); continue; }
      old.exec(MIGRATIONS[version]); old.pragma(`user_version = ${version + 1}`);
    }
    old.exec(`INSERT INTO accounts (id, name, email, is_admin, status, created_at, updated_at, sql_name) VALUES ('ada', 'Ada', 'ada@example.test', 0, 'active', '${now}', '${now}', 'ada');
      INSERT INTO projects (id, name, created_at, updated_at, owner_id) VALUES ('P', 'Survey', '${now}', '${now}', 'ada');
      INSERT INTO maps (id, name, created_at, updated_at, owner_id, project_id) VALUES ('M', 'Map', '${now}', '${now}', 'ada', 'P');
      INSERT INTO data_tables (id, name, format, file, row_count, created_at, owner_id) VALUES ('D', 'roads', 'geoparquet', 'tables/d.parquet', 1, '${now}', 'ada');
      INSERT INTO project_datasets VALUES ('P', 'D', '${now}');`);
    old.close();
    const upgraded = open(file);
    try {
      expect([filingChanges("map", "M", "P", upgraded), filingChanges("dataset", "D", "P", upgraded)]).toEqual([0, 0]);
      projects.changeMembers("P", { removeMaps: ["M"], removeTables: ["D"] }, upgraded);
      expect([filingChanges("map", "M", "P", upgraded), filingChanges("dataset", "D", "P", upgraded)]).toEqual([1, 1]);
    } finally { upgraded.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
