import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseRules } from "../../../scripts/check-class-pairs.mjs";

/**
 * A settings card on a phone, or beside a side menu that stands open: in one
 * too narrow for a label and its control side by side the control stands under
 * the label. The card's own width decides, so every tab changes at the same
 * one; how wide things are then is a browser's to measure.
 */

type Rule = { selectors: string[]; context: string; decls: { prop: string; value: string }[] };
const HERE = "src/components/settings";
const rules = (file: string): Rule[] => parseRules(readFileSync(`${HERE}/${file}.module.css`, "utf8"));
const sheets = readdirSync(HERE).filter((name) => name.endsWith(".module.css")).map((name) => name.replace(".module.css", ""));
const declared = (file: string, context: string, selector: string) => rules(file)
  .filter((rule) => rule.context === context && rule.selectors.includes(selector))
  .flatMap((rule) => rule.decls.map((d) => `${d.prop}: ${d.value}`));

const NARROW = "@container (max-width: 420px)", PHONE = "@container (max-width: 320px)";

describe("a settings card too narrow for two columns", () => {
  it("is measured by its own width", () => {
    expect(declared("SettingsCard", "", ".card")).toContain("container-type: inline-size");
  });

  it("puts the control under its label, at the distance of a stacked row", () => {
    const at = (list: string[], prop: string) => list.find((d) => d.startsWith(`${prop}: `));
    const stacked = declared("SettingRows", "", ".row[data-stack]"), narrow = declared("SettingRows", NARROW, ".row");
    for (const prop of ["grid-template-columns", "row-gap", "align-items"]) {
      expect(at(stacked, prop), prop).toBeDefined();
      expect(at(narrow, prop), prop).toBe(at(stacked, prop));
    }
    expect(narrow).toContain("overflow-wrap: anywhere");
  });

  it("breaks the name of a variable only there", () => {
    expect(declared("SettingRows", "", ".lockedNote code")).toContain("white-space: nowrap");
    expect(declared("SettingRows", NARROW, ".lockedNote code")).toEqual(["white-space: normal"]);
  });

  it("stands the server's settings one under the other", () => {
    expect(declared("SystemTab", "@container server-settings (max-width: 420px)", ".table :is(tbody, tr, td)")).toEqual(["display: block"]);
  });

  it("changes at the same widths in every tab", () => {
    const widths = new Set(sheets.flatMap((file) => rules(file).map((rule) => rule.context)).filter((context) => context.startsWith("@container (")));
    expect([...widths].sort()).toEqual([PHONE, NARROW]);
  });
});
