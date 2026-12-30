import type { Database } from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ACTION_RULES, canReach, isPermitted } from "@/lib/auth/reach";
import { open } from "@/lib/metadata/db";
import { testAccountScope } from "@/lib/test-support/accounts";
import { PERMISSIONS, REFERENCE_EXCEPTIONS } from "./reference-intro";

/**
 * The API page's table and sentences, asked of the rules that the server
 * applies. Lena owns the map, the workflow and the dataset and is only a
 * Viewer of the project they are in, which is Tom's; Jonas edits, Mara views,
 * Ada is an admin with no part in it.
 */
type Family = "map" | "workflow" | "dataset";
type Act = readonly [family: Family, action: string];
type Who = "lena" | "tom" | "jonas" | "mara" | "ada";

/** What each row of the table speaks of; the first is reaching, which has no action. */
const SPOKEN_OF: readonly (readonly Act[] | "reach")[] = [
  "reach",
  [["map", "edit"], ["map", "sketch"], ["workflow", "edit"], ["workflow", "run"]],
  [["dataset", "mutate"], ["dataset", "refresh"]],
  [["map", "publish"], ["map", "unpublish"], ["map", "publication"], ["map", "delete"], ["workflow", "delete"], ["dataset", "delete"]],
];
/** The actions the table leaves out, so that a new one is a decision. */
const LEFT_OUT: readonly Act[] = [["map", "capture"], ["map", "transfer"], ["map", "duplicate"],
  ["workflow", "transfer"], ["workflow", "duplicate"], ["dataset", "readers"]];
const ID: Record<Family, string> = { map: "M", workflow: "W", dataset: "D" };
const FAMILIES = Object.keys(ID) as Family[];

let db: Database;
const now = "2026-01-01T00:00:00.000Z";
beforeEach(() => {
  db = open(":memory:");
  for (const who of ["lena", "tom", "jonas", "mara", "ada"]) testAccountScope(db, who);
  db.exec(`UPDATE accounts SET is_admin = 1 WHERE id = 'ada';
    INSERT INTO projects (id, name, created_at, updated_at, owner_id) VALUES ('P', 'Survey', '${now}', '${now}', 'tom');
    INSERT INTO project_people VALUES ('P', 'lena', 'viewer', '${now}'), ('P', 'jonas', 'editor', '${now}'), ('P', 'mara', 'viewer', '${now}');
    INSERT INTO maps (id, name, created_at, updated_at, owner_id, project_id) VALUES ('M', 'Filed', '${now}', '${now}', 'lena', 'P');
    INSERT INTO recipes (id, name, origin, created_at, updated_at, owner_id, project_id) VALUES ('W', 'Filed', 'workflow', '${now}', '${now}', 'lena', 'P');
    INSERT INTO data_tables (id, name, format, file, row_count, created_at, owner_id) VALUES ('D', 'roads', 'geoparquet', 'tables/d.parquet', 1, '${now}', 'lena');
    INSERT INTO project_datasets VALUES ('P', 'D', '${now}');`);
});
afterEach(() => db.close());

const reaches = (who: Who) => FAMILIES.map(family => canReach(testAccountScope(db, who), family, ID[family], db));
const may = (who: Who, [family, action]: Act) => isPermitted(testAccountScope(db, who), family, ID[family], action as never, db);
/** One answer for all of a row's actions, or the answers when they differ. */
const answer = (who: Who, acts: readonly Act[] | "reach") => {
  const answers = acts === "reach" ? reaches(who) : acts.map(act => may(who, act));
  return new Set(answers).size === 1 ? answers[0] : answers;
};
const deactivateOwner = () => db.exec("UPDATE accounts SET status = 'deactivated' WHERE id = 'lena'");

describe("the table on the API page", () => {
  it("speaks of every action there is, or leaves it out by name", () => {
    const named = [...SPOKEN_OF.flatMap(acts => acts === "reach" ? [] : acts), ...LEFT_OUT].map(act => act.join(" ")).sort();
    expect(named).toEqual(FAMILIES.flatMap(family => Object.keys(ACTION_RULES[family]).map(action => `${family} ${action}`)).sort());
    expect(SPOKEN_OF).toHaveLength(PERMISSIONS.length);
  });

  it.each(PERMISSIONS.map((row, index) => [row.act, row, SPOKEN_OF[index]] as const))("%s: says what the server answers", (_act, row, acts) => {
    expect({ viewer: answer("mara", acts), editor: answer("jonas", acts), owner: answer("lena", acts) })
      .toEqual({ viewer: row.viewer, editor: row.editor, owner: row.owner });
  });
});

describe("the sentences under it", () => {
  const changing = [["map", "edit"], ["workflow", "edit"]] as const, run = ["workflow", "run"] as const;

  it("a project’s owner changes and runs its maps and workflows, owns none of them, and decides who is in it", () => {
    expect(REFERENCE_EXCEPTIONS).toContain("A project’s owner can also change and run the maps and workflows in it, and decides who is in the project.");
    expect(answer("tom", SPOKEN_OF[1])).toBe(true);
    expect(answer("tom", SPOKEN_OF[2])).toBe(false);
    expect(answer("tom", SPOKEN_OF[3])).toBe(false);
    expect((["tom", "jonas", "lena"] as const).map(who => isPermitted(testAccountScope(db, who), "project", "P", "membership", db))).toEqual([true, false, false]);
  });

  it("what belongs to a deactivated account is opened and run, but not changed", () => {
    expect(REFERENCE_EXCEPTIONS).toContain("What belongs to a deactivated account can be opened and run, but not changed.");
    deactivateOwner();
    for (const who of ["tom", "jonas", "mara"] as const) {
      expect(answer(who, "reach"), who).toBe(true);
      expect(may(who, run), who).toBe(who !== "mara");
      for (const act of [...changing, ...SPOKEN_OF[2] as Act[], ...SPOKEN_OF[3] as Act[]]) expect(may(who, act), `${who} ${act.join(" ")}`).toBe(false);
    }
  });

  it("an admin has no part in it for being one", () => {
    expect(REFERENCE_EXCEPTIONS).toContain("Admins get no extra access to other people’s work.");
    expect(answer("ada", "reach")).toBe(false);
    db.exec(`INSERT INTO project_people VALUES ('P', 'ada', 'viewer', '${now}')`);
    expect(SPOKEN_OF.map(acts => answer("ada", acts))).toEqual(PERMISSIONS.map(row => row.viewer));
  });
});
