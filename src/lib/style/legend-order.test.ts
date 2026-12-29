import { describe, expect, it } from "vitest";
import { legendName } from "./legend-order";

describe("what a layer is called where the map is read", () => {
  it("is its title in the legend, else its own name", () => {
    expect(legendName({ name: "districts_v2", legendTitle: "Districts" })).toBe("Districts");
    expect(legendName({ name: "districts_v2", legendTitle: null })).toBe("districts_v2");
    expect(legendName({ name: "districts_v2" })).toBe("districts_v2");
  });

  it("is its own name where the title is only spaces", () => {
    expect(legendName({ name: "districts_v2", legendTitle: "  " })).toBe("districts_v2");
  });
});
