import { describe, expect, it } from "vitest";
import { UNUSABLE_BUILT_IN_HOSTS } from "@/lib/test-support/basemaps";
import { builtInAddresses, builtInHostFor } from "./built-in-basemaps";

/**
 * Where the built-in styles come from, for each value the variable may
 * hold. What matters most is what an unusable value never does: name the
 * default host.
 */
const addressesFor = (value: string | undefined) => builtInAddresses(builtInHostFor(value));

describe("the host of the built-in styles", () => {
  it.each([undefined, ""])("is the default host while nothing is set (%j)", (value) => {
    expect(builtInHostFor(value).state).toBe("default");
    expect(addressesFor(value)).toEqual({
      dark: "https://tiles.openfreemap.org/styles/dark",
      light: "https://tiles.openfreemap.org/styles/positron",
      streets: "https://tiles.openfreemap.org/styles/liberty",
    });
  });

  it.each([
    ["https://maps.example.org", "https://maps.example.org"],
    ["https://maps.example.org/", "https://maps.example.org"],
    ["http://10.0.0.5:8080", "http://10.0.0.5:8080"],
    ["https://maps.example.org/basemaps", "https://maps.example.org/basemaps"],
    ["https://maps.example.org/basemaps/", "https://maps.example.org/basemaps"],
    [" HTTPS://Maps.Example.org/Basemaps\n", "https://maps.example.org/Basemaps"],
  ])("is the operator's own for %j, the three styles at the default host's names under it", (value, base) => {
    expect(builtInHostFor(value)).toEqual({ state: "own", base });
    expect(addressesFor(value)).toEqual({ dark: `${base}/styles/dark`, light: `${base}/styles/positron`, streets: `${base}/styles/liberty` });
  });

  it.each<readonly [string, string]>([...UNUSABLE_BUILT_IN_HOSTS, ["an empty query", "https://maps.example.org/?"], ["a host alone", "maps.example.org"], ["spaces alone", "  "], ["a scheme alone", "https://"]])(
    "is nowhere for %s: no address at all, and never the default host", (_, value) => {
      expect(builtInHostFor(value)).toEqual({ state: "unusable", base: null });
      expect(addressesFor(value)).toBeNull();
    });
});
