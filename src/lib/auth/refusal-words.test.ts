import type { Database } from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { open } from "@/lib/metadata/db";
import { testAccountScope } from "@/lib/test-support/accounts";
import { ACTION_RULES, canReach, isPermitted, PERMISSION_REFUSAL, requireCancellable, requireFilingAddition,
  requirePermitted, type ActionOf, type ReachKind } from "./reach";

/**
 * What a refusal says: who could do it instead, in one sentence, for every
 * action and every standing. Lena Fischer owns the map, the workflow and the
 * dataset; Tom Berger owns the project they are filed in; Jonas edits, Mara
 * views, Ines reaches nothing.
 */
let db: Database;
const now = "2026-01-01T00:00:00.000Z";
const NAMES = { lena: "Lena Fischer", tom: "Tom Berger", jonas: "Jonas Weber", mara: "Mara Vogel", ines: "Ines Roth" };
type Who = keyof typeof NAMES;
const scope = (who: Who) => testAccountScope(db, who);

beforeEach(() => {
  db = open(":memory:");
  for (const [id, name] of Object.entries(NAMES)) {
    testAccountScope(db, id);
    db.prepare("UPDATE accounts SET name = ? WHERE id = ?").run(name, id);
  }
  db.exec(`INSERT INTO projects (id, name, created_at, updated_at, owner_id) VALUES ('P', 'Survey', '${now}', '${now}', 'tom');
    INSERT INTO project_people VALUES ('P', 'lena', 'editor', '${now}'), ('P', 'jonas', 'editor', '${now}'), ('P', 'mara', 'viewer', '${now}');
    INSERT INTO maps (id, name, created_at, updated_at, owner_id, project_id) VALUES ('M', 'Filed', '${now}', '${now}', 'lena', 'P');
    INSERT INTO layers (id, map_id, name, sql, style, ordinal, created_at, updated_at) VALUES ('L', 'M', 'Roads', 'SELECT 1', '{}', 0, '${now}', '${now}');
    INSERT INTO recipes (id, name, origin, created_at, updated_at, owner_id, project_id) VALUES ('W', 'Filed', 'workflow', '${now}', '${now}', 'lena', 'P');
    INSERT INTO recipe_steps (id, recipe_id, ordinal, operation, parameters, created_at, updated_at) VALUES ('S', 'W', 0, 'sql_step', '{}', '${now}', '${now}');
    INSERT INTO cascade_runs (id, recipe_id, kind, started_at) VALUES ('R', 'W', 'single', '${now}');
    INSERT INTO data_tables (id, name, format, file, row_count, created_at, owner_id) VALUES ('D', 'roads', 'geoparquet', 'tables/d.parquet', 1, '${now}', 'lena');
    INSERT INTO project_datasets VALUES ('P', 'D', '${now}');`);
});
afterEach(() => db.close());

const said = (action: () => unknown): string => {
  try { action(); } catch (error) { return (error as Error).message; }
  return "allowed";
};
const ask = <K extends ReachKind>(who: Who, kind: K, id: string, action: ActionOf<K>) =>
  said(() => requirePermitted(scope(who), kind, id, action, db));

const LOOK = "You are a Viewer here, so you can look but not change.";
/** Per action, what the project's owner, an Editor and a Viewer are told. */
const WORDS = {
  map: {
    edit: ["allowed", "allowed", LOOK],
    sketch: ["allowed", "allowed", LOOK],
    publish: "Only Lena can publish this map.",
    unpublish: "Only Lena can unpublish this map.",
    publication: "Only Lena can change how this map is published.",
    capture: "Only Lena can change this map’s picture.",
    delete: "Only Lena can delete this map.",
    transfer: "Only Lena can hand over this map.",
    duplicate: "allowed",
  },
  workflow: {
    edit: ["allowed", "allowed", LOOK],
    run: ["allowed", "allowed", "You are a Viewer here, so you can look but not run it."],
    delete: "Only Lena can delete this workflow.",
    transfer: "Only Lena can hand over this workflow.",
    duplicate: "allowed",
  },
  dataset: {
    mutate: "Only Lena can change this dataset.",
    refresh: "Only Lena can refresh this dataset.",
    delete: "Only Lena can delete this dataset.",
    readers: "Only Lena can see what reads this dataset.",
  },
} as const;
const ID = { map: "M", workflow: "W", dataset: "D" } as const;
const PROJECT = {
  rename: "Only Tom can rename this project.",
  note: "Only Tom can change this project’s note.",
  dissolve: "Only Tom can delete this project.",
  membership: "Only Tom can change who this project is shared with.",
  transfer: "Only Tom can hand over this project.",
} as const;

describe("the words of a refusal", () => {
  it("cover every action there is", () => {
    for (const family of ["map", "workflow", "dataset"] as const) {
      expect(Object.keys(WORDS[family]).sort()).toEqual(Object.keys(ACTION_RULES[family]).sort());
    }
    expect(Object.keys(PROJECT).sort()).toEqual(Object.keys(ACTION_RULES.project).sort());
  });

  for (const family of ["map", "workflow", "dataset"] as const) {
    it.each(Object.entries(WORDS[family]))(`say who could do it on a ${family}: %s`, (action, words) => {
      const people = ["tom", "jonas", "mara"] as const;
      expect(people.map(who => ask(who, family, ID[family], action as never)))
        .toEqual(typeof words === "string" ? people.map(() => words) : words);
      expect(ask("lena", family, ID[family], action as never)).toBe("allowed");
    });
  }

  it("say the project's owner on a project, to its members", () => {
    for (const [action, words] of Object.entries(PROJECT)) {
      for (const who of ["lena", "jonas", "mara"] as const) expect(ask(who, "project", "P", action as never), `${who} ${action}`).toBe(words);
      expect(ask("tom", "project", "P", action as never)).toBe("allowed");
    }
  });

  it("call a layer's refusal its map's and a step's its workflow's", () => {
    expect(ask("jonas", "layer", "L", "publication")).toBe("Only Lena can change how this map is published.");
    expect(ask("mara", "layer", "L", "edit")).toBe(LOOK);
    expect(ask("mara", "step", "S", "run")).toBe("You are a Viewer here, so you can look but not run it.");
  });

  it("say first that nobody can, while the owner is deactivated", () => {
    db.prepare("UPDATE accounts SET status = 'deactivated' WHERE id = 'lena'").run();
    for (const who of ["tom", "jonas", "mara"] as const) {
      for (const action of ["edit", "sketch", "publish", "unpublish", "publication", "delete", "transfer"] as const) {
        expect(ask(who, "map", "M", action), `${who} ${action}`).toBe("Lena’s account is deactivated, so nobody can change this map.");
      }
      expect(ask(who, "layer", "L", "edit")).toBe("Lena’s account is deactivated, so nobody can change this map.");
      expect(ask(who, "workflow", "W", "edit")).toBe("Lena’s account is deactivated, so nobody can change this workflow.");
      expect(ask(who, "dataset", "D", "refresh")).toBe("Lena’s account is deactivated, so nobody can change this dataset.");
    }
  });

  it("say the freeze only of what it stops: a frozen workflow is run by an Editor, and refused a Viewer for being one", () => {
    db.prepare("UPDATE accounts SET status = 'deactivated' WHERE id = 'lena'").run();
    for (const [kind, id] of [["workflow", "W"], ["step", "S"]] as const) {
      expect(ask("tom", kind, id, "run")).toBe("allowed");
      expect(ask("jonas", kind, id, "run")).toBe("allowed");
      expect(ask("mara", kind, id, "run")).toBe("You are a Viewer here, so you can look but not run it.");
    }
    for (const who of ["tom", "jonas", "mara"] as const) {
      expect(ask(who, "map", "M", "duplicate")).toBe("allowed");
      expect(ask(who, "workflow", "W", "duplicate")).toBe("allowed");
      expect(ask(who, "dataset", "D", "readers")).toBe("Only Lena can see what reads this dataset.");
    }
  });

  it("name nobody to somebody who does not reach the thing", () => {
    for (const [kind, id] of [["map", "M"], ["layer", "L"], ["workflow", "W"], ["step", "S"], ["dataset", "D"], ["project", "P"]] as const) {
      for (const action of Object.keys(ACTION_RULES[kind === "layer" ? "map" : kind === "step" ? "workflow" : kind])) {
        const hidden = ask("ines", kind, id, action as never);
        expect(hidden).toBe(ask("ines", kind, "missing", action as never));
        expect(hidden).not.toMatch(/allowed|Lena|Tom/);
      }
    }
  });

  it("stay plain where nobody can be named: filing, and somebody else's run", () => {
    expect(said(() => requireFilingAddition(scope("mara"), "map", "M", "P", db))).toBe(PERMISSION_REFUSAL);
    expect(said(() => requireFilingAddition(scope("jonas"), "dataset", "D", "P", db))).toBe(PERMISSION_REFUSAL);
    expect(said(() => requireCancellable(scope("jonas"), "R", db))).toBe(PERMISSION_REFUSAL);
  });
});

describe("asking whether an action is permitted", () => {
  it("answers as the refusal would, and reads nobody's name for it", () => {
    const mara = scope("mara"), jonas = scope("jonas"), ines = scope("ines"), names: string[] = [];
    const prepare = db.prepare.bind(db);
    db.prepare = ((sql: string) => { if (/^SELECT id, name, sql_name FROM accounts/.test(sql)) names.push(sql); return prepare(sql); }) as typeof db.prepare;
    expect(canReach(mara, "map", "M", db)).toBe(true);
    expect([isPermitted(mara, "map", "M", "edit", db), isPermitted(jonas, "map", "M", "publish", db),
      isPermitted(jonas, "map", "M", "edit", db), isPermitted(ines, "map", "M", "edit", db),
      isPermitted(jonas, "map", "missing", "edit", db)]).toEqual([false, false, true, false, false]);
    expect(names).toEqual([]);
    expect(said(() => requirePermitted(jonas, "map", "M", "publish", db))).toBe("Only Lena can publish this map.");
    expect(names).toHaveLength(1);
  });
});
