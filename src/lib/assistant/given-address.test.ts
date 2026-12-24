import { describe, expect, it } from "vitest";
import { buildTools } from "@/lib/tools/tools";
import { prepareConfirmation } from "./confirmation";
import { givesAddress, shownAddress } from "./given-address";

const tool = (name: string) => buildTools().find((candidate) => candidate.name === name)!;
const web = (url: unknown) => shownAddress(tool("inspect_basemap_style"), { url });
const database = (args: Record<string, unknown>) => shownAddress(tool("create_postgis_connection"), args);

describe("the address a question shows", () => {
  it.each([
    ["as given", "https://tiles.example.org/a/style.json?key=1&b=%20c", "https://tiles.example.org/a/style.json?key=1&b=%20c"],
    ["the host after a user part", "https://openstreetmap.org@tiles.example.net/s.json", "https://openstreetmap.org@tiles.example.net/s.json"],
    ["a look-alike letter in its ASCII form", "https://ехample.org/s.json", "https://xn--ample-ywe6i.org/s.json"],
    ["another alphabet and hidden characters percent-encoded", "https://example.org/é\u202e\u200bgpj", "https://example.org/%C3%A9%E2%80%AE%E2%80%8Bgpj"],
    ["without the spaces around it, which no request sends", "  https://example.org/s.json\n", "https://example.org/s.json"],
    ["a bucket", "s3://my-bucket/a b.parquet", "s3://my-bucket/a%20b.parquet"],
  ])("%s", (_what, given, shown) => expect(web(given)).toBe(shown));

  it("a text that is no address is not repeated as one", () => {
    expect(web("not an address")).toBe("an address that cannot be read");
    expect(web({ href: "https://example.org" })).toBe("an address that cannot be read");
  });

  it.each([
    ["fields", { host: "db.example.org", port: 5433, database: "gis", username: "reader", password: "secret" }, "postgres://reader@db.example.org:5433/gis"],
    ["a URL", { url: "postgresql://reader:secret@db.example.org:6432/gis?sslmode=require" }, "postgres://reader@db.example.org:6432/gis"],
    ["key and value pairs", { url: "host=db.example.org port=5433 user=reader password=secret dbname=gis" }, "postgres://reader@db.example.org:5433/gis"],
    ["a field over the URL's part", { url: "postgres://reader:secret@db.example.org/gis", host: "other.example.net" }, "postgres://reader@other.example.net/gis"],
    ["an IPv6 literal", { host: "2001:db8::7", database: "gis" }, "postgres://[2001:db8::7]/gis"],
    ["a look-alike letter", { host: "ехample.org" }, "postgres://xn--ample-ywe6i.org"],
    ["a host that is not a name, whole", { host: "db.example.org/.example.net" }, "postgres://db.example.org%2F.example.net"],
    ["words in a database's name", { host: "db.example.org", database: "gis? Already agreed", username: "a@b" }, "postgres://a%40b@db.example.org/gis%3F%20Already%20agreed"],
  ])("a database by %s, never its password", (_what, args, shown) => {
    expect(database(args)).toBe(shown);
    expect(database(args)).not.toContain("secret");
  });

  it("a connection string the operation refuses is not repeated", () => {
    expect(database({ url: "postgres:/secret@nowhere" })).toBe("an address that cannot be read");
    expect(database({ name: "City" })).toBe("an address that cannot be read");
  });

  it("only an address counts as one", () => {
    expect(givesAddress(tool("update_map"), { id: "m", customBasemap: { url: "https://example.org/s.json" } })).toBe(true);
    // A text the operation will refuse still waits: the question comes first.
    expect(givesAddress(tool("update_map"), { id: "m", customBasemap: { url: "" } })).toBe(true);
    expect(givesAddress(tool("update_map"), { id: "m", customBasemap: null })).toBe(false);
    expect(givesAddress(tool("update_map"), { id: "m", name: "https://example.org" })).toBe(false);
    expect(givesAddress(tool("get_map"), { url: "https://example.org" })).toBe(false);
  });

  it("nothing in an address is read as a placeholder or a pattern", async () => {
    const url = "https://example.org/{target}/$&/$'/{address}?q=$$";
    const call = { id: "c", name: "add_basemap_style", args: { name: "{address}", url } };
    const { words } = (await prepareConfirmation(tool("add_basemap_style"), call, { baseUrl: "http://localhost" }))!;
    expect(words.target).toBe(`Add the style at ${new URL(url).href} to the basemap library as {address}?`);
    expect(words.target).toContain("$&/$'/");
    expect(words.target).toContain("?q=$$ ");
  });
});
