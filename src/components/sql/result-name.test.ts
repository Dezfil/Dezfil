import { describe, expect, it } from "vitest";
import type { TableListing } from "../api";
import { resultName } from "./result-name";

const listing = (...names: string[]) => names.map((typed) => ({ name: typed.split(".").pop(), qualifiedName: typed }) as unknown as TableListing);

describe("the name proposed for a saved result", () => {
  it.each<[string, string, string[], string]>([
    ["the first table that is read, without its owner", "SELECT * FROM jonas.gaps JOIN roads ON true", ["roads", "jonas.gaps"], "gaps_result"],
    ["the next free one", "SELECT * FROM jonas.gaps", ["jonas.gaps", "gaps_result", "gaps_result_2"], "gaps_result_3"],
    ["somebody else’s dataset takes no name of one’s own", "SELECT * FROM jonas.gaps", ["jonas.gaps", "jonas.gaps_result"], "gaps_result"],
    ["a saved result that is read again", "SELECT * FROM gaps_result_2", ["gaps_result", "gaps_result_2"], "gaps_result_3"],
    ["one’s own dataset, with one’s own name in front", "SELECT * FROM lena.roads", ["roads"], "roads_result"],
    ["a table inside WITH, not the name that WITH makes", "WITH roads AS (SELECT * FROM parks) SELECT * FROM roads", ["roads", "parks"], "parks_result"],
    ["no table", "SELECT 1", ["roads"], "query_result"],
    ["no table, for the second time", "SELECT * FROM range(3)", ["query_result"], "query_result_2"],
    ["a query on query_result", "SELECT * FROM query_result", ["query_result"], "query_result_2"],
  ])("%s", (_what, sql, names, proposed) => expect(resultName(sql, listing(...names), "lena")).toBe(proposed));

  it("counts what was saved a moment ago, before the list has it", () => {
    expect(resultName("SELECT * FROM roads", listing("roads"), "lena", ["roads_result"])).toBe("roads_result_2");
  });
});
