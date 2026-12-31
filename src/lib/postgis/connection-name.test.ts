import type { Database } from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as metadata from "@/lib/metadata/db";
import { insertConnection } from "@/lib/metadata/connections";
import { testAccountScope } from "@/lib/test-support/accounts";
import { callAs, ROADS, tokenFor } from "@/lib/test-support/rule-roads";

/**
 * A person's connections have different names. A name that is taken is refused
 * in words, before the database is asked anything, and decided again as the
 * connection is written.
 */
const source = vi.hoisted(() => ({ test: vi.fn() }));
vi.mock("@/lib/postgis/access", async (original) => ({
  ...await original<typeof import("@/lib/postgis/access")>(), testConnection: source.test,
}));

const HEALTH = { serverVersion: "fixture", postgisVersion: "fixture" };
const VALUES = { host: "db.example.test", port: 5432, database: "gis", username: "reader", password: "stored-secret", ssl: true, sslVerify: true };
const TAKEN = { status: 409, body: { error: { code: "name_taken", message: "You already have a connection named “City”. Choose another name." } } };

let db: Database, token: string;
const save = (account: string, id: string, name: string) => insertConnection(testAccountScope(db, account), { ...VALUES, id, name }, db);
beforeEach(() => {
  db = metadata.open(":memory:");
  vi.spyOn(metadata, "metadataDb").mockReturnValue(db);
  vi.spyOn(console, "error").mockImplementation(() => {});
  token = tokenFor(db, "alice");
  source.test.mockReset().mockResolvedValue(HEALTH);
  save("alice", "city", "City"); save("alice", "roads", "Roads"); save("bob", "bobs", "Rivers");
});
afterEach(() => { vi.restoreAllMocks(); db.close(); });
const rows = () => db.prepare("SELECT * FROM pg_connections ORDER BY id").all();
const add = (road: (typeof ROADS)[number], name: string) => callAs(db, road, "alice", token, "create_postgis_connection", { ...VALUES, name });
const edit = (road: (typeof ROADS)[number], change: Record<string, unknown>, id = "roads") => callAs(db, road, "alice", token, "update_postgis_connection", { id, ...change });

describe.each(ROADS)("a connection name that is taken, by %s", (road) => {
  it.each<[string, () => ReturnType<typeof add>]>([
    ["adding", () => add(road, " City ")],
    ["renaming", () => edit(road, { name: "City" })],
    ["renaming and changing the database at once", () => edit(road, { name: "City", database: "next" })],
  ])("is refused when %s, before the database is contacted", async (_what, call) => {
    const before = rows();
    expect(await call()).toEqual(TAKEN);
    expect(source.test).not.toHaveBeenCalled();
    expect(rows()).toEqual(before);
    expect(console.error).not.toHaveBeenCalled();
  });

  it.each<[string, () => ReturnType<typeof add>]>([
    ["adding", () => add(road, "Lakes")],
    ["changing", () => edit(road, { name: "Lakes", database: "next" })],
  ])("is refused when it was taken while %s was being tested", async (_what, call) => {
    source.test.mockImplementation(async () => { save("alice", "lakes", "Lakes"); return HEALTH; });
    const answer = await call();
    expect(answer).toEqual({ status: 409, body: { error: { code: "name_taken", message: TAKEN.body.error.message.replace("City", "Lakes") } } });
    expect(rows()).toHaveLength(4);
    expect(db.prepare("SELECT name, database FROM pg_connections WHERE id = 'roads'").get()).toEqual({ name: "Roads", database: "gis" });
  });

  it("is free where only somebody else has it, and for the connection that has it", async () => {
    expect((await edit(road, { name: "Rivers" })).status).toBe(200);
    expect((await edit(road, { name: "Rivers", database: "next" })).status).toBe(200);
    expect((await edit(road, { database: "third" })).status).toBe(200);
    expect(db.prepare("SELECT name, database FROM pg_connections WHERE id = 'roads'").get()).toEqual({ name: "Rivers", database: "third" });
  });
});
