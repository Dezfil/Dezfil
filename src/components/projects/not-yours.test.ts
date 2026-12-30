import { describe, expect, it } from "vitest";
import { onlyTheyAdd, staysOutLine, type NotYours } from "./not-yours";

const lena = { name: "Lena Vogel", sqlName: "lena_vogel" }, tom = { name: "Tom Berger", sqlName: "tom" };
const dataset = (name: string, owner?: NotYours["owner"]): NotYours => ({ kind: "dataset", name, owner });
const workflow = (name: string, owner?: NotYours["owner"]): NotYours => ({ kind: "workflow", name, owner });

describe("somebody else's thing", () => {
  it("says whose it is and that only they can add it", () => {
    const said = onlyTheyAdd(lena);
    expect([said.whose, said.whose + said.rest]).toEqual(["Lena Vogel", "Lena Vogel’s. Only they can add it to a project."]);
    expect(onlyTheyAdd(undefined)).toEqual({ whose: null, rest: "Only its owner can add it to a project." });
  });

  it.each([
    ["none", [], null],
    ["one", [dataset("wf_district_rates", lena)], "Lena Vogel’s wf_district_rates stays out. Only they can add it."],
    ["one workflow", [workflow("Collisions per district", lena)], "Lena Vogel’s Collisions per district stays out. Only they can add it."],
    ["one whose owner is not named", [dataset("rates")], "rates stays out. Only its owner can add it."],
    ["several of one person", [dataset("a", lena), dataset("b", lena), dataset("c", lena)], "3 datasets of Lena Vogel stay out. Only they can add them."],
    ["several of one person, of different kinds", [dataset("a", lena), dataset("b", lena), workflow("c", lena)], "3 items of Lena Vogel stay out. Only they can add them."],
    ["several workflows of one person", [workflow("a", lena), workflow("b", lena)], "2 workflows of Lena Vogel stay out. Only they can add them."],
    ["several of several people", [dataset("a", lena), dataset("b", tom), dataset("c", lena)], "3 datasets of other people stay out. Only their owners can add them."],
    ["two people of one name", [dataset("a", lena), dataset("b", { ...lena, sqlName: "lena_vogel_2" })], "2 datasets of other people stay out. Only their owners can add them."],
    ["several, one whose owner is not named", [dataset("a"), workflow("b", lena)], "2 items of other people stay out. Only their owners can add them."],
  ] as const)("%s", (_case, items, line) => {
    expect(staysOutLine(items)).toBe(line);
  });
});
