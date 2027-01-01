import { describe, expect, it } from "vitest";
import { findOperations } from "@/lib/assistant/discovery";
import { analyticalGuidance } from "@/lib/assistant/guidance";
import { OPERATIONS } from "@/lib/operations/catalog";
import { buildTools } from "@/lib/tools/tools";
import { asSearched, kindWord } from "./kind-word";

/**
 * The app says "table" for what the API calls a dataset, and whoever says
 * "dataset" is still understood: in a search, and by the assistant.
 */
describe("one word for a table", () => {
  it("is said for the kind that the API calls a dataset, and every other kind keeps its own", () => {
    expect((["map", "workflow", "dataset"] as const).map(kindWord)).toEqual(["map", "workflow", "table"]);
  });

  it("finds a tool for whoever types the other one", () => {
    const found = (typed: string) => OPERATIONS.filter(({ label, blurb }) => `${label} ${blurb}`.toLowerCase().includes(asSearched(typed))).map(({ id }) => id);
    expect(found("dataset")).toContain("sql_step");
    expect(found(" Dataset ")).toEqual(found("table"));
    expect(asSearched("Buffer")).toBe("buffer");
  });

  it("is looked up as the other one by the assistant", () => {
    const names = (query: string) => findOperations(query, buildTools()).matches.map(({ name }) => name);
    expect(names("delete a dataset")).toEqual(names("delete a table"));
    expect(names("delete a dataset")).toContain("delete_table");
    expect(names("list datasets")).toContain("list_tables");
    expect(analyticalGuidance()).toContain("A table and a dataset are the same thing");
  });
});
