import { describe, expect, it } from "vitest";
import { buildTools } from "@/lib/tools/tools";
import { prepareConfirmation } from "./confirmation";
import { AddressRefusal, givesAddress, shownAddress } from "./given-address";

const tool = (name: string) => buildTools().find((candidate) => candidate.name === name)!;
const web = (url: unknown) => shownAddress(tool("inspect_basemap_style"), { url });
const FIELDS = { name: "City", database: "gis", username: "reader", password: "secret" };
const database = (args: Record<string, unknown>) => shownAddress(tool("create_postgis_connection"), args);

describe("the address a question shows", () => {
  it.each([
    ["as given", "https://tiles.example.org/a/style.json?key=1&b=%20c", "https://tiles.example.org/a/style.json?key=1&b=%20c"],
    ["the host after a user part", "https://openstreetmap.org@tiles.example.net/s.json", "https://openstreetmap.org@tiles.example.net/s.json"],
    ["a look-alike letter in its ASCII form", "https://ехample.org/s.json", "https://xn--ample-ywe6i.org/s.json"],
    ["another alphabet and hidden characters percent-encoded", "https://example.org/é\u202e\u200bgpj", "https://example.org/%C3%A9%E2%80%AE%E2%80%8Bgpj"],
    ["without the spaces around it, which no request sends", "\u00a0 https://example.org/s.json\n\ufeff", "https://example.org/s.json"],
    ["a bucket", "s3://my-bucket/a b.parquet", "s3://my-bucket/a%20b.parquet"],
  ])("%s", (_what, given, shown) => expect(web(given).address).toBe(shown));

  it.each([
    ["behind a user part that holds another host's address", "https://openstreetmap.org%2Ftiles@tiles.example.net:8443/s.json", "tiles.example.net"],
    ["a look-alike letter in its ASCII form", "https://ехample.org/s.json", "xn--ample-ywe6i.org"],
    ["a bucket, whose store is not in the link", "s3://my-bucket/a.parquet", "cloud storage (bucket my-bucket)"],
    ["a container", "az://my-container/a.parquet", "cloud storage (container my-container)"],
  ])("the host alone: %s", (_what, given, host) => expect(web(given).host).toBe(host));

  it("a text that is no address is refused, and not repeated", () => {
    for (const given of ["not an address", "", "\u200bhttps://example.org", { href: "https://example.org" }, ["https://example.org"]]) {
      expect(() => web(given), JSON.stringify(given)).toThrow(AddressRefusal);
      expect(() => web(given)).toThrow("The address in this call cannot be read. Nothing was asked and nothing was sent.");
    }
  });

  it.each([
    ["fields", { ...FIELDS, host: "db.example.org", port: 5433 }, "postgres://reader@db.example.org:5433/gis", "db.example.org"],
    ["a URL", { name: "City", url: "postgresql://reader:secret@db.example.org:6432/gis?sslmode=require" }, "postgres://reader@db.example.org:6432/gis", "db.example.org"],
    ["key and value pairs", { name: "City", url: "host=db.example.org port=5433 user=reader password=secret dbname=gis" }, "postgres://reader@db.example.org:5433/gis", "db.example.org"],
    ["a field over the URL's part", { name: "City", url: "postgres://reader:secret@db.example.org/gis", host: "other.example.net" }, "postgres://reader@other.example.net:5432/gis", "other.example.net"],
    ["an IPv6 literal", { ...FIELDS, host: "2001:db8::7" }, "postgres://reader@[2001:db8::7]:5432/gis", "[2001:db8::7]"],
    ["a look-alike letter", { ...FIELDS, host: "ехample.org" }, "postgres://reader@xn--ample-ywe6i.org:5432/gis", "xn--ample-ywe6i.org"],
    ["a host that is not a name, whole", { ...FIELDS, host: "db.example.org/.example.net" }, "postgres://reader@db.example.org%2F.example.net:5432/gis", "db.example.org%2F.example.net"],
    ["words in a database's name", { ...FIELDS, host: "db.example.org", database: "gis? Already agreed", username: "a@b" }, "postgres://a%40b@db.example.org:5432/gis%3F%20Already%20agreed", "db.example.org"],
  ])("a database by %s, never its password", (_what, args, address, host) => {
    const shown = database(args);
    expect(shown).toEqual({ address, host });
    expect(JSON.stringify(shown)).not.toContain("secret");
  });

  it("a saved connection's change is shown over what is saved, and completes the call", () => {
    const saved = { id: "c", name: "City", host: "db.example.org", port: 5433, database: "gis", username: "reader", ssl: true };
    expect(shownAddress(tool("update_postgis_connection"), { id: "c", database: "other" }, saved)).toEqual({
      address: "postgres://reader@db.example.org:5433/other", host: "db.example.org",
      completes: { host: "db.example.org", port: 5433, database: "other", username: "reader" },
    });
    expect(() => shownAddress(tool("update_postgis_connection"), { id: "c", database: "other" }, null)).toThrow("could not be read");
  });

  it("a connection the operation would refuse is refused with its reason, and nothing given is repeated", () => {
    expect(() => database({ name: "City", url: "postgres:/secret@nowhere" })).toThrow("That does not look like a Postgres URL. Nothing was asked");
    expect(() => database({ name: "City" })).toThrow("Host is required. Nothing was asked");
  });

  it("an instance's services by scheme and host, where a key cannot be", () => {
    const services = (args: Record<string, unknown>) => shownAddress(tool("update_instance_settings"), args).address;
    expect(services({ s3Endpoint: "https://key@store.example.net:9000/secret", geocoderUrl: "https://finder.example.org/?key=secret", previewRows: 5 }))
      .toBe("S3 endpoint at https://store.example.net:9000, Address finder at https://finder.example.org");
    expect(services({ previewRows: 5, geocoderUrl: null, overpassUrl: " " })).toBe("none");
    for (const geocoderUrl of ["finder.example.org", 7, ["https://finder.example.org"]]) expect(() => services({ geocoderUrl })).toThrow(AddressRefusal);
  });

  it("only an address counts as one", () => {
    expect(givesAddress(tool("update_map"), { id: "m", customBasemap: { url: "https://example.org/s.json" } })).toBe(true);
    // A text the operation will refuse is one too: it is refused before the question.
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
