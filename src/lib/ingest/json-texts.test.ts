import { mkdtempSync, rmSync } from "node:fs";
import { readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withConnection } from "@/lib/duckdb";
import { closeMetadataDb } from "@/lib/metadata/db";
import { listTables } from "@/lib/metadata/tables";
import { testAccountScope } from "@/lib/test-support/accounts";
import { ingestSource } from "./gdal-formats";
import { whereBroken } from "./json-texts";
import { lit } from "./sql";

// As it is, and watched.
vi.mock("./json-texts", { spy: true });

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(process.env.DEZFIL_DATA_DIR!, "json-texts-"));
  vi.stubEnv("DEZFIL_DATA_DIR", path.join(dir, "data"));
});
afterEach(() => { closeMetadataDb(); vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

async function upload(content: string | Buffer) {
  const file = path.join(dir, "trees.geojson");
  await writeFile(file, content);
  return (await ingestSource(testAccountScope(), file, "trees.geojson")).tables[0];
}
const left = async (folder: string) => readdir(path.join(dir, "data", folder)).catch(() => []);
async function rows(content: string | Buffer) {
  const table = await upload(content);
  expect(await left("tmp")).toEqual([]);
  return withConnection(async (conn) => (await conn.runAndReadAll(`SELECT n, ST_AsText(geom) AS at FROM read_parquet(${lit(path.join(dir, "data", table.file))})`)).getRowsJson());
}

const tree = (n: number, more = "") => `{"type":"Feature","properties":{"n":${n}${more}},"geometry":{"type":"Point","coordinates":[${n},50]}}`;
const three = [1, 2, 3].map((n) => tree(n)), planted = three.map((_, i) => [i + 1, `POINT (${i + 1} 50)`]);
/** Properties as no JSON has them and the reader takes. */
const TAKEN = [',"a":NaN', ',"a":-infinity', ',"a":"x\ty"', ',"a":1,', ',"a":-01', ',"a":[00.5,01]', ',"a":.5', ',"a":[-.5, .5]', ',"a":1.', ',"a":"1. ,} .5"'];
const spread = (text: string) => JSON.stringify(JSON.parse(text), null, 2);

describe("a file of features one after the other", () => {
  it.each<[string, string]>([
    ["on a line each", three.join("\n")],
    ["on a line each, with empty lines and an end", `\n${three.join("\r\n\r\n")}\r\n`],
    ["behind a byte order mark", `\ufeff${three.join("\n")}`],
    ["with nothing between them", three.join("")],
    ["with a space between them", three.join(" ")],
    ["over several lines each", three.map(spread).join("\n")],
    ["as a text sequence", three.map((text) => `\x1e${text}\n`).join("")],
    ["as a text sequence over several lines, behind a byte order mark", `\ufeff${three.map((text) => `\x1e${spread(text)}\n`).join("")}`],
  ])("is read whole: %s", async (_how, content) => {
    expect(await rows(content)).toEqual(planted);
  });

  it("is read whole where there is one", async () => {
    for (const content of [three[0], `${three[0]}\n`, `\ufeff${three[0]}\n\n`, `\x1e${three[0]}\n`]) expect(await rows(content)).toEqual([planted[0]]);
  });

  it("keeps the shapes that stand by themselves", async () => {
    const shape = '{"type":"Point","coordinates":[9,50]}';
    expect(await rows([three[0], shape, three[2]].join("\n"))).toEqual([planted[0], [null, "POINT (9 50)"], planted[2]]);
    expect(await rows([shape, three[1]].join(""))).toEqual([[null, "POINT (9 50)"], planted[1]]);
  });

  it("is read where the reader takes more than JSON has", async () => {
    for (const value of TAKEN) expect(await rows([tree(1, value), three[1]].join("\n")), value).toEqual(planted.slice(0, 2));
  });

  it("takes no sign inside a text for an end", async () => {
    const odd = tree(1, ',"text":"}{ \\" ]} \\\\"');
    expect(await rows([odd, three[1], odd].join(""))).toEqual([planted[0], planted[1], planted[0]]);
  });

  it("is read whole where one is longer than a piece of the file", async () => {
    const long = tree(2, `,"text":"${"ü}".repeat(1_500_000)}"`);
    expect(await rows([three[0], long, three[2]].join("\n"))).toEqual(planted);
  });

  it.each<[string, (long: string) => string]>([
    ["in the order of the alphabet, as programs write them that sort", (long) => `{"geometry":{"coordinates":[1,50],"type":"Point"},"properties":{"n":1,"text":"${long}"},"type":"Feature"}`],
    ["behind text that looks like it", (long) => `{"geometry":{"coordinates":[1,50],"type":"Point"},"properties":{"n":1,"text":"${long} \\"type\\":\\"Point\\"}","type":"Topology"},"type":"Feature"}`],
  ])("is read whole where the first is long and says at its end what it is: %s", async (_how, first) => {
    expect(await rows([first("ü}".repeat(500_000)), three[1], three[2]].join("\n"))).toEqual(planted);
  });

  it("is turned by the system that each of them names", async () => {
    const crs = '{"type":"name","properties":{"name":"EPSG:25832"}}', at = (n: number) => `{"type":"Feature","crs":${crs},"properties":{"n":${n}},"geometry":{"type":"Point","coordinates":[500000,${5_500_000 + n}]}}`;
    for (const between of ["\n", ""]) {
      const read = await rows([at(1), at(2)].join(between));
      expect(read.map(([n]) => n)).toEqual([1, 2]);
      for (const [, place] of read) expect(place).toMatch(/^POINT \((?:9|8\.99999\d*|9\.00000\d*) 49\.65\d+\)$/);
    }
  });
});

describe("a file that holds more than its features, or less", () => {
  const refused = async (content: string | Buffer, why: string) => {
    await expect(upload(content)).rejects.toMatchObject({ code: "malformed_file", status: 422, message: `The file could not be read as geojson: ${why}` });
    expect([listTables(), await left("tables"), await left("tmp")]).toEqual([[], [], []]);
  };
  const none = (line: string) => `what begins in line ${line} is no feature: correct or remove it`;
  const broken = (line: string) => `what begins in line ${line} is not written as JSON: correct or remove it`;
  const open = (line: string) => `what begins in line ${line} has no end: the file is cut off or damaged there`;
  const second = (line: string) => `something else begins in line ${line}, behind the end of what it holds: save that as a file of its own, or remove it`;
  const list = (...features: string[]) => `{"type":"FeatureCollection","features":[${features.join(",")}]}`;

  it.each<[string, string, string]>([
    ["a line cut off at the end", [three[0], three[1], three[2].slice(0, 60)].join("\n"), open("3")],
    ["a line that is damaged", [three[0], three[1].slice(0, -3), three[2]].join("\n"), open("2")],
    ["the first line damaged", [three[0].slice(0, -3), three[1], three[2]].join("\n"), open("1")],
    ["a bracket too many", [three[0], `${three[1]}}`, three[2]].join("\n"), none("2")],
    ["an object that is no feature", [three[0], '{"a":1}', three[2]].join("\n"), none("2")],
    ["a list", [three[0], "[1]", three[2]].join("\n"), none("2")],
    ["no object", [three[0], "null", three[2]].join("\n"), none("2")],
    ["a collection among features", [three[0], list(three[1])].join("\n"), none("2")],
    ["commas between them", three.join(",\n"), none("1")],
    ["a text in quotes", [three[0], '"b"', three[2]].join("\n"), none("2")],
    ["a line cut off before its type", [three[0], three[1], three[2].slice(0, 8)].join("\n"), open("3")],
    ["a type that stands twice", [three[0], three[1].replace("{", '{"type":"Feature",').replace('"Feature","properties"', '"Point","properties"')].join("\n"), "it holds 2 features, and only 1 of them can be read"],
    ["a damaged line behind some that the reader takes", [...TAKEN.map((value) => tree(1, value)), tree(3).replace('"n":3', '"n":three')].join("\n"), broken(String(TAKEN.length + 1))],
    ["a name in two letter cases", [tree(1, ',"Name":1,"name":2'), three[1]].join("\n"), 'it has the column name "name" twice, and capital letters make no difference: rename one'],
    ["words behind them", `${three.join("\n")}\n\nthe end`, none("5")],
    ["a line that is no JSON", [three[0], tree(2).replace('"n":2', '"n":two'), three[2]].join("\n"), broken("2")],
    ["a line in single quotes", [three[0], "{'type':'Feature','properties':{'n':2},'geometry':null}"].join("\n"), broken("2")],
    ["two collections", `${list(three[0])}\n${list(three[1])}`, second("2")],
    ["two collections with nothing between them", list(three[0]) + list(three[1]), second("1")],
    ["words behind a collection", `${list(...three)}\nthe end`, second("2")],
    ["records that are no features", '{"a":1}\n{"a":2}', second("2")],
    ["a collection cut off", list(...three).slice(0, -40), open("1")],
  ])("is refused, and the sentence says where: %s", (_what, content, why) => refused(content, why));

  it("is refused where the first is long and no feature", async () => {
    await refused([`{"a":"${"b".repeat(1_100_000)}"}`, three[1]].join("\n"), second("2"));
  });

  it("is looked over for damage only where the reader gives no reason of its own", async () => {
    const look = vi.mocked(whereBroken).mockClear();
    await expect(upload([tree(1, ',"Name":1,"name":2'), three[1]].join("\n"))).rejects.toThrow('it has the column name "name" twice');
    expect(look).not.toHaveBeenCalled();
    await refused([three[0], tree(2).replace('"n":2', '"n":two')].join("\n"), broken("2"));
    expect(look).toHaveBeenCalledOnce();
  });

  it("counts the lines of a long file", async () => {
    await refused([...Array.from({ length: 12_000 }, (_, n) => tree(n)), tree(1).slice(0, 30)].join("\n"), open("12,001"));
  });
});
