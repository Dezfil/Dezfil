import { describe, expect, it } from "vitest";
import { geometryDoor, openingTab } from "./geometry-door";

const plain = { geometryColumn: null, canSet: true, guess: false, dismissed: false, panelOpen: false };

describe("where a table without geometry offers Set geometry", () => {
  it.each([
    ["a guess: beside it", { guess: true }, "strip"],
    ["no guess: at the top", {}, "primary"],
    ["Not now pressed: at the top", { guess: true, dismissed: true }, "primary"],
    ["the panel is open: nowhere", { guess: true, panelOpen: true }, null],
    ["the panel is open, no guess: nowhere", { panelOpen: true }, null],
    ["someone else's table, a result, any other that cannot be set: nowhere", { canSet: false }, null],
    ["the same, with a guess: nowhere", { canSet: false, guess: true }, null],
    ["a table with geometry: nowhere", { geometryColumn: "geometry", guess: true }, null],
  ] as const)("%s", (_, facts, door) => {
    expect(geometryDoor({ ...plain, ...facts })).toBe(door);
  });
});

it("a table without geometry opens on its rows, any other on its map", () => {
  expect(openingTab({ geometryColumn: null })).toBe("data");
  expect(openingTab({ geometryColumn: "geometry" })).toBe("map");
  expect(openingTab(null)).toBe("map");
});
