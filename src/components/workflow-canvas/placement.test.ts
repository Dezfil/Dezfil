import { describe, expect, it } from "vitest";
import {
  BIKES,
  DISTRICTS,
  POPULATION,
  RACKS,
  RACKS_ARRANGED,
  buffer,
  graphOf,
  joinByKey,
  layoutOf,
  note,
  rwanda,
  spatialJoin,
  sql,
} from "./canvas-fixtures";
import { initialPositions } from "./placement";

/** Opening a workflow: what each tile without a saved place gets. */

const TABLES = { [DISTRICTS]: RACKS_ARRANGED[DISTRICTS], [BIKES]: RACKS_ARRANGED[BIKES], [POPULATION]: RACKS_ARRANGED[POPULATION] };

describe("a workflow none of whose tiles has a saved place opens arranged", () => {
  it("never arranged", () => {
    expect(initialPositions(graphOf(RACKS), { ...layoutOf({}), updatedAt: null })).toEqual(RACKS_ARRANGED);
  });

  it("with only a note saved", () => {
    expect(initialPositions(graphOf(RACKS), layoutOf({}, [note()]))).toEqual(RACKS_ARRANGED);
  });

  it("with saved places only for tiles that are gone", () => {
    expect(initialPositions(graphOf(RACKS), layoutOf({ gone: { x: 900, y: 900 }, "src:gone_too": { x: 0, y: 900 } }))).toEqual(RACKS_ARRANGED);
  });
});

describe("a workflow with saved places", () => {
  it("keeps them all and lands the rest in columns", () => {
    expect(initialPositions(graphOf(RACKS), layoutOf(TABLES))).toEqual({ ...TABLES, joined: { x: 288, y: 40 }, keyed: { x: 528, y: 40 } });
  });

  it("finds a table's place whatever its name's case", () => {
    const layout = layoutOf({ keyed: { x: 0, y: 0 } });
    layout.sources = { Berlin_Districts: { x: 8, y: 16 } };
    expect(initialPositions(graphOf(RACKS), layout)[DISTRICTS]).toEqual({ x: 8, y: 16 });
  });

  it("puts a table a SQL step was edited to read under the first column", () => {
    const steps = [spatialJoin("joined", "berlin_districts", "bike_racks"), joinByKey("keyed", "joined", "district_population"), sql("more", "keyed", "parks")];
    const saved = { ...RACKS_ARRANGED, more: { x: 768, y: 184 } };
    expect(initialPositions(graphOf(steps), layoutOf(saved))).toEqual({ ...saved, "src:parks": { x: 48, y: 472 } });
  });

  it("moves none of the shipped example's tiles for a new one", () => {
    const { written, layout } = rwanda();
    const before = initialPositions(graphOf(written), layout);
    const after = initialPositions(graphOf([...written, buffer("near", "schools")]), layout);
    expect(after).toEqual({ ...before, "src:schools": { x: 328, y: 624 }, near: { x: 568, y: 624 } });
  });
});
