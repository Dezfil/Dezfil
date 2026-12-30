import type { Database } from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as metadata from "@/lib/metadata/db";
import { connectionPassword, getConnection, insertConnection } from "@/lib/metadata/connections";
import { testAccountScope } from "@/lib/test-support/accounts";
import { callAs, ROADS, tokenFor } from "@/lib/test-support/rule-roads";

/**
 * Two changes to one connection, the second saved while the first is still
 * testing. A change names some fields; the rest was tested as it was saved
 * when the change began, and is not written over what was saved since.
 */
const source = vi.hoisted(() => ({ test: vi.fn() }));
vi.mock("@/lib/postgis/access", async (original) => ({
  ...await original<typeof import("@/lib/postgis/access")>(), testConnection: source.test,
}));

const ID = "saved", ACTOR = "alice";
const SAVED = { name: "City", host: "db.example.test", port: 5432, database: "gis", username: "reader", password: "stored-secret", ssl: false, sslVerify: false };
type Saved = typeof SAVED;
type Change = Partial<Saved> & { url?: string };
const CHANGED = { error: { code: "input_changed", message: "The connection was changed while this change was being tested; nothing was saved. Reload it before trying again." } };

let db: Database, token: string;
beforeEach(() => {
  db = metadata.open(":memory:");
  vi.spyOn(metadata, "metadataDb").mockReturnValue(db);
  token = tokenFor(db, ACTOR);
  source.test.mockReset().mockResolvedValue({ serverVersion: "fixture", postgisVersion: "fixture" });
});
afterEach(() => { vi.restoreAllMocks(); db.close(); });

const scope = () => testAccountScope(db, ACTOR);
const start = (values: Partial<Saved>) => insertConnection(scope(), { id: ID, ...SAVED, ...values }, db);
function stored(): Saved | null {
  const row = getConnection(scope(), ID, db);
  if (!row) return null;
  const { name, host, port, database, username, ssl, sslVerify } = row;
  return { name, host, port, database, username, ssl, sslVerify, password: connectionPassword(scope(), ID, db)! };
}
const send = (road: (typeof ROADS)[number], change: Change) => callAs(db, road, ACTOR, token, "update_postgis_connection", { id: ID, ...change });
/** Sends `first`, and lets `meanwhile` happen while its test runs. */
async function during(road: (typeof ROADS)[number], first: Change, meanwhile: () => Promise<unknown>) {
  source.test.mockImplementationOnce(async () => { await meanwhile(); return { serverVersion: "fixture", postgisVersion: "fixture" }; });
  return send(road, first);
}
async function saves(change: Change) {
  const answer = await send("token", change);
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
}

const TO_NEXT = "postgres://reader:stored-secret@db.example.test:5432/gis?channel_binding=require";
/** The first change, the second one, and what the first began from. */
const REFUSED: [string, Change, Change, Partial<Saved>?][] = [
  ["a check turned on by a URL", { database: "next" }, { url: TO_NEXT }],
  ["a check turned on", { database: "next" }, { sslVerify: true }, { ssl: true }],
  ["SSL turned on", { username: "editor" }, { ssl: true }],
  ["both turned on, for a change that leaves both out by name", { ssl: false, sslVerify: false, username: "editor" }, { ssl: true, sslVerify: true }],
  ["both turned off", { database: "next" }, { ssl: false, sslVerify: false, password: "stored-secret" }, { ssl: true, sslVerify: true }],
  ["another host", { database: "next" }, { host: "other.example.test", password: "other-secret" }],
  ["another port", { database: "next" }, { port: 6543, password: "stored-secret" }],
  ["another database", { username: "editor" }, { database: "next" }],
  ["another user", { database: "next" }, { username: "editor" }],
  ["another password", { database: "next" }, { password: "rotated-secret" }],
  ["the same field, set to something else", { database: "next" }, { database: "third" }],
  ["another password, for a change that brings its own", { password: "mine" }, { password: "rotated-secret" }],
];

describe("a change saved while an older one is being tested", () => {
  it.each(REFUSED)("stays as saved, and the older one is refused: %s", async (_what, first, second, from = {}) => {
    for (const road of ROADS) {
      db.prepare("DELETE FROM pg_connections").run();
      start(from);
      let between: Saved | null = null;
      const answer = await during(road, first, async () => { await saves(second); between = stored(); });
      expect(between).not.toEqual({ ...SAVED, ...from });
      expect(answer).toEqual({ status: 409, body: CHANGED });
      expect(stored()).toEqual(between);
      expect(JSON.stringify(answer.body)).not.toMatch(/secret/);
    }
  });

  it("can be followed by the older one again, on what is saved by then", async () => {
    start({});
    await during("token", { database: "next" }, () => saves({ url: TO_NEXT }));
    await saves({ database: "next" });
    expect(stored()).toEqual({ ...SAVED, database: "next", ssl: true, sslVerify: true });
    expect(source.test.mock.lastCall![0]).toMatchObject({ database: "next", ssl: true, sslVerify: true });
  });

  it.each<[string, Change, Change[], Partial<Saved>]>([
    ["a new name stays beside another field", { database: "next" }, [{ name: "Renamed" }], { database: "next", name: "Renamed" }],
    ["a name the older one asks for is its own", { database: "next", name: "Mine" }, [{ name: "Renamed" }], { database: "next", name: "Mine" }],
    ["a change that is taken back leaves what was tested", { database: "next" }, [{ username: "editor" }, { username: "reader" }], { database: "next" }],
    ["one that changes nothing is none", { database: "next" }, [{ username: "reader" }], { database: "next" }],
  ])("%s", async (_what, first, seconds, expected) => {
    start({});
    const answer = await during("token", first, async () => { for (const second of seconds) await saves(second); });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(stored()).toEqual({ ...SAVED, ...expected });
  });

  it("does not bring back a connection deleted meanwhile", async () => {
    start({});
    const answer = await during("token", { database: "next" }, () => callAs(db, "token", ACTOR, token, "delete_postgis_connection", { id: ID }));
    expect(answer.status).toBe(404);
    expect(stored()).toBeNull();
  });
});
