import { describe, expect, it } from "vitest";
import type { BasemapKey } from "@/lib/basemap";
import { viewTheme, type ViewTheme } from "./view-theme";

const BOTH: ViewTheme[] = ["light", "dark"];

describe("the tone of a published page", () => {
  it("is the author's until the reader picks a basemap", () => {
    expect(BOTH.map((authored) => viewTheme(authored, undefined))).toEqual(BOTH);
  });

  it.each<[BasemapKey, ViewTheme]>([["dark", "dark"], ["light", "light"], ["streets", "light"]])(
    "is that of %s once it is picked: %s, whatever the author chose", (picked, tone) => {
      expect(BOTH.map((authored) => viewTheme(authored, picked))).toEqual([tone, tone]);
    });

  it.each<[string, BasemapKey | null]>([["Satellite", "satellite"], ["Auto", null]])(
    "is the author's again once %s is picked, which has none of its own", (_, picked) => {
      expect(BOTH.map((authored) => viewTheme(authored, picked))).toEqual(BOTH);
    });
});
