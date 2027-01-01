import type { Database } from "better-sqlite3";
import { afterEach, beforeEach, expect, it } from "vitest";
import { open } from "@/lib/metadata/db";
import { createFirstAccount, signIn } from "./accounts";
import { authenticateSession, createApiToken, signOut } from "./credentials";
import { sessionName } from "./page-session";

const email = "ada@example.test", password = "field notebooks at dawn";
let db: Database, secret: string;
beforeEach(async () => {
  db = open(":memory:");
  ({ secret } = await createFirstAccount({ name: "Ada", email, password }, db));
});
afterEach(() => { db.close(); });
const named = (value?: string, headers: Record<string, string> = {}) =>
  sessionName(new Request("http://instance.test/maps/a", { headers: { ...headers, ...(value ? { cookie: `dezfil_session=${value}` } : {}) } }), db);

it("names a session the same for as long as it lasts, and the next one otherwise", async () => {
  const first = named(secret);
  expect(first).toMatch(/^[0-9a-f]{24}$/);
  authenticateSession(secret, db, Date.now() + 60_000);
  expect(named(secret)).toBe(first);
  const next = await signIn(email, password, db);
  expect(named(next.secret)).toMatch(/^[0-9a-f]{24}$/);
  expect(named(next.secret)).not.toBe(first);
});

it("gives away neither the session's id nor its secret", () => {
  const { id } = authenticateSession(secret, db)!.credential;
  expect(secret).not.toContain(named(secret)!);
  expect(id.replaceAll("-", "")).not.toContain(named(secret)!);
});

it("names none where no session stands behind the page", () => {
  const context = authenticateSession(secret, db)!;
  const token = createApiToken(context, "CLI", db);
  expect([named(), named("made up"), named(undefined, { authorization: `Bearer ${token.secret}` })]).toEqual([null, null, null]);
  signOut(context, db);
  expect(named(secret)).toBeNull();
});
