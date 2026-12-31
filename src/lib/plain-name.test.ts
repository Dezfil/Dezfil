import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { registeredName, nameProblem } from "@/components/builder/drawer/operation-form";
import { deriveTableName } from "@/lib/ingest/naming";
import { baseSqlName } from "@/lib/metadata/sql-names";
import { typedOutputNameProblem } from "@/lib/operations/output-names";
import { suggestStem } from "@/lib/osm/query";
import { sketchBaseName } from "@/lib/sketch/naming";
import { plainName } from "./plain-name";

/** Names as people and their systems write them, and the plain name each
 * becomes. The second spelling of a name is the one macOS stores: a letter
 * and its dots apart. */
const NAMES: [written: string, plain: string][] = [
  ["Zählstellen Straße Übung", "zahlstellen_strasse_ubung"],
  ["Zählstellen Straße Übung".normalize("NFD"), "zahlstellen_strasse_ubung"],
  ["GROẞE STRASSE", "grosse_strasse"],
  ["Smørrebrød på Ærø", "smorrebrod_pa_aero"],
  ["Łódź i Gdańsk", "lodz_i_gdansk"],
  ["Đorđe, œuvre", "dorde_oeuvre"],
  ["Þingvellir og Ísafjörður", "thingvellir_og_isafjordur"],
  ["Diyarbakır, İzmir", "diyarbakir_izmir"],
  ["Ħal Għargħur", "hal_gharghur"],
  ["Straßen Übersicht 2025!", "strassen_ubersicht_2025"],
];

describe("a plain name from text", () => {
  it.each(NAMES)("%s", (written, plain) => {
    expect(plainName(written)).toBe(plain);
  });

  it("is the same wherever a name is made: a file, a typed result, a drawn layer, a person, an OpenStreetMap value", () => {
    for (const [written, plain] of NAMES) {
      expect(deriveTableName(`${written}.csv`, new Set())).toBe(plain);
      expect(registeredName(written)).toBe(plain);
      expect(sketchBaseName(written)).toBe(`${plain}_sketch`);
      expect(baseSqlName({ name: written, email: "x@example.com" })).toBe(plain.slice(0, 32));
      expect(suggestStem([{ key: "name", value: written }] as Parameters<typeof suggestStem>[0])).toBe(`osm_${plain}`);
    }
  });

  it("takes a name of such letters alone, and refuses one with none", () => {
    expect(nameProblem("ß", () => false)).toBeNull();
    expect(typedOutputNameProblem("ß")).toBeNull();
    expect(plainName("Ø")).toBe("o");
    expect(nameProblem("---", () => false)).toBe("The name needs a letter from a to z or a digit.");
    expect(plainName("---")).toBe("");
    expect(plainName("北京")).toBe("");
  });

  it("is made in one place", () => {
    const files = execFileSync("git", ["ls-files", "src"], { encoding: "utf8" }).split("\n")
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && file !== "src/lib/plain-name.ts");
    const own = files.filter((file) => /normalize\("NFKD"\)|\[\^a-z0-9\]\+\/g, "_"/.test(readFileSync(file, "utf8")));
    expect(own).toEqual([]);
  });
});
