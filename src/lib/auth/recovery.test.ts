import type { Database } from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { open } from "@/lib/metadata/db";
import { insertAccount, markOriginalAccount, listAccounts } from "@/lib/metadata/accounts";
import { issueSession, authenticateSession, authenticateToken, createApiToken } from "./credentials";
import { issueLink } from "./link-issuance.mjs";
import { recoverAdmin, RECOVERY_LIFETIME_MS } from "./recovery.mjs";
import { readAssistantKey, saveAssistantKey } from "@/lib/assistant/keys/store";
import { runAdminRecover } from "../../../scripts/admin-recover.mjs";

let directory: string, db: Database;
const now = Date.parse("2026-01-01T00:00:00Z");
const origin = "https://maps.example.test";
function add(id: string) {
  const account = insertAccount({ id, name: id, email: `${id}@example.test`, passwordHash: "existing hash",
    isAdmin: true, status: "active", now: new Date(now).toISOString() }, db);
  const session = issueSession(account, db, now);
  const context = authenticateSession(session.secret, db, now)!;
  const token = createApiToken(context, "API and MCP", db, now);
  const link = db.transaction(() => issueLink(id, "reset", db, now)).immediate();
  return { account, session, token, link };
}
function snapshot(id?: string) {
  return ["accounts", "auth_sessions", "auth_tokens", "auth_links"].map(table => db.prepare(
    `SELECT * FROM ${table}${id ? ` WHERE ${table === "accounts" ? "id" : "account_id"} = ?` : ""} ORDER BY id`,
  ).all(...(id ? [id] : [])));
}
beforeEach(() => { directory = mkdtempSync(path.join(process.env.DEZFIL_DATA_DIR!, "admin-recovery-")); db = open(path.join(directory, "metadata.sqlite")); });
afterEach(() => { vi.unstubAllEnvs(); if (db.open) db.close(); rmSync(directory, { recursive: true, force: true }); });

it("removes the recovered admin's own assistant key and leaves everyone else's", () => {
  add("ada"); markOriginalAccount("ada", db); add("lin");
  saveAssistantKey("ada", "anthropic", "sk-recovered-admin-000000000", db);
  saveAssistantKey("lin", "openai", "sk-other-admin-000000000000", db);
  recoverAdmin({ dataDir: directory, origin, email: "ada@example.test" }, now + 1);
  expect(readAssistantKey("ada", db)).toBeNull();
  expect(readAssistantKey("lin", db)).toMatchObject({ key: "sk-other-admin-000000000000" });
});

it("atomically replaces links and revokes the target password, sessions and API/MCP tokens only", () => {
  const target = add("ada"); markOriginalAccount("ada", db);
  const other = add("lin"); const beforeOther = snapshot("lin");
  const result = recoverAdmin({ dataDir: directory, origin, email: " ADA@example.test " }, now + 1);
  expect(RECOVERY_LIFETIME_MS).toBe(15 * 60_000);
  expect(result).toMatchObject({ account: { id: "ada", email: "ada@example.test" }, expiresAt: now + 1 + 15 * 60_000 });
  const url = new URL(result.url);
  expect(url.origin).toBe(origin); expect(url.pathname).toBe("/accept"); expect(url.search).toBe("");
  const secret = new URLSearchParams(url.hash.slice(1)).get("secret")!;
  expect(secret).toMatch(/^dz_link_[\w-]{43}$/);
  expect(authenticateSession(target.session.secret, db, now + 1)).toBeNull();
  expect(authenticateToken(target.token.secret, db, now + 1)).toBeNull();
  expect(db.prepare("SELECT password_hash FROM accounts WHERE id = 'ada'").get()).toEqual({ password_hash: null });
  expect(db.prepare("SELECT revoked_at FROM auth_links WHERE account_id = 'ada' ORDER BY created_at").all())
    .toEqual([{ revoked_at: now + 1 }, { revoked_at: null }]);
  expect(snapshot("lin")).toEqual(beforeOther);
  expect(authenticateToken(other.token.secret, db, now + 1)).not.toBeNull();
  expect(JSON.stringify(snapshot())).not.toContain(secret);
  expect(JSON.stringify(listAccounts(db))).not.toMatch(/secret|password|hash/);
  expect(listAccounts(db)[0]).toMatchObject({ id: "ada", isAdmin: true, isOriginal: true, sqlName: target.account.sqlName });
});

it("rolls back every revocation if replacement insertion fails and prints no link", async () => {
  add("ada"); markOriginalAccount("ada", db);
  db.exec("CREATE TRIGGER fail_link BEFORE INSERT ON auth_links BEGIN SELECT RAISE(ABORT, 'injected failure'); END");
  const before = snapshot();
  const output: string[] = [], errors: string[] = [];
  expect(await runAdminRecover(["--data-dir", directory, "--origin", origin],
    { isTTY: true, write: value => output.push(value), error: value => errors.push(value) })).toBe(1);
  expect(snapshot()).toEqual(before); expect(output).toEqual([]);
  expect(errors.join("")).not.toMatch(/dz_link_|existing hash|injected failure/);
});

it("requires terminal output before changing credentials, and discloses only account, expiry and one fragment link", async () => {
  const target = add("ada"); markOriginalAccount("ada", db);
  const before = snapshot(); const output: string[] = [], errors: string[] = [];
  const args = ["--data-dir", directory, "--origin", origin];
  const io = { isTTY: false, write: (value: string) => output.push(value), error: (value: string) => errors.push(value) };
  expect(await runAdminRecover(args, io)).toBe(1); expect(snapshot()).toEqual(before); expect(output).toEqual([]);
  expect(errors.join("")).toMatch(/terminal/);
  errors.length = 0;
  expect(await runAdminRecover(args, { ...io, isTTY: true, write: value => {
    // A separate connection observes revocation before any disclosure.
    expect(db.prepare("SELECT password_hash FROM accounts WHERE id = 'ada'").get()).toEqual({ password_hash: null });
    expect(authenticateToken(target.token.secret, db, now)).toBeNull();
    output.push(value);
  } })).toBe(0);
  expect(output).toHaveLength(1); expect(errors).toEqual([]);
  expect(output[0].match(/dz_link_/g)).toHaveLength(1);
  expect(output[0]).toContain('"ada@example.test"'); expect(output[0]).toMatch(/Expires: \d{4}-\d\d-\d\dT/);
  for (const secret of [target.session.secret, target.token.secret, target.link.secret, "existing hash"]) expect(output[0]).not.toContain(secret);
});

it.each(["unknown", "member", "invited", "deactivated", "ambiguous", "origin"])("refuses %s through the command without changing any credentials", async scenario => {
  add("ada"); markOriginalAccount("ada", db); add("lin");
  if (scenario === "member") db.exec("UPDATE accounts SET is_admin = 0 WHERE id = 'lin'");
  if (scenario === "invited" || scenario === "deactivated") db.prepare("UPDATE accounts SET status = ? WHERE id = 'lin'").run(scenario);
  const before = snapshot(), output: string[] = [], errors: string[] = [];
  const args = ["--data-dir", directory, "--origin", scenario === "origin" ? "https://example.test/path" : origin];
  if (scenario !== "ambiguous") args.push("--email", scenario === "unknown" ? "unknown@example.test" : "lin@example.test");
  expect(await runAdminRecover(args, { isTTY: true, write: value => output.push(value), error: value => errors.push(value) })).toBe(1);
  expect(snapshot()).toEqual(before); expect(output).toEqual([]);
  expect(errors.join("")).toMatch(/active admin|--email|origin/i);
});

it.each([[], ["--data-dir", "x"], ["--origin", origin], ["--wat", "x"], ["--help", "--origin", origin],
  ["--data-dir", "x", "--origin", origin, "--origin", origin], ["--email"]].map(args => ({ args })))("rejects invalid command arguments $args", async ({ args }) => {
  const output: string[] = [], errors: string[] = [];
  expect(await runAdminRecover(args, { isTTY: true, write: value => output.push(value), error: value => errors.push(value) })).toBe(1);
  expect(output).toEqual([]); expect(errors.join("")).toMatch(/Usage:/);
});

it.each(["DEZFIL_EXTERNAL_SIGN_IN_KEYS", "DEZFIL_EXTERNAL_SIGN_IN_AUDIENCE"])("refuses recovery with %s before opening any store", async variable => {
  add("ada"); markOriginalAccount("ada", db); const before = snapshot();
  vi.stubEnv(variable, "configured");
  const message = "This instance signs people in through its sign-in service. Passwords and sign-in links are unavailable.";
  // A nonexistent store and invalid origin would otherwise fail first.
  expect(() => recoverAdmin({ dataDir: path.join(directory, "absent"), origin: "invalid" })).toThrow(message);
  const output: string[] = [], errors: string[] = [];
  expect(await runAdminRecover(["--data-dir", directory, "--origin", origin],
    { isTTY: true, write: value => output.push(value), error: value => errors.push(value) })).toBe(1);
  expect(errors).toEqual([message + "\n"]); expect(output).toEqual([]); expect(snapshot()).toEqual(before);
});

/** A terminal that answers the command's questions in order; past the answers given, its input has ended. */
function asking(answers: (string | null)[], env: Record<string, string | undefined> = {}) {
  const output: string[] = [], errors: string[] = [], questions: string[] = [];
  const io = { isTTY: true, canAsk: true, env, write: (value: string) => { output.push(value); },
    error: (value: string) => { errors.push(value); },
    ask: async (question: string) => { questions.push(question); return answers.length ? answers.shift()! : null; } };
  return { io, output, errors, questions };
}
const linkIn = (output: string[]) => /https?:\/\/\S+\/accept#secret=dz_link_\S+/.exec(output.join(""))?.[0] ?? "";
const addressQuestion = (port = "3000") => `Address you open Dezfil at [http://localhost:${port}]: `;

describe("the command in a terminal that can answer", () => {
  it("asks for the address, suggests this machine on the server's port, and takes Enter for it", async () => {
    add("ada"); markOriginalAccount("ada", db);
    const first = asking([""]);
    expect(await runAdminRecover(["--data-dir", directory], first.io)).toBe(0);
    expect(first.questions).toEqual([addressQuestion()]);
    expect(first.output).toHaveLength(1);
    expect(first.output[0]).toMatch(/^Account: "ada@example.test"\n/);
    expect(first.output[0]).toContain("Maps and data are unchanged.");
    expect(linkIn(first.output)).toMatch(/^http:\/\/localhost:3000\/accept#secret=dz_link_/);
    const second = asking([""], { PORT: "3100" });
    expect(await runAdminRecover(["--data-dir", directory], second.io)).toBe(0);
    expect(second.questions).toEqual([addressQuestion("3100")]);
    expect(linkIn(second.output)).toMatch(/^http:\/\/localhost:3100\/accept#secret=dz_link_/);
  });

  it("takes a typed address, and the data directory from DEZFIL_DATA_DIR when --data-dir is left out", async () => {
    add("ada"); markOriginalAccount("ada", db);
    const run = asking(["  https://maps.example.test/ "], { DEZFIL_DATA_DIR: directory });
    expect(await runAdminRecover([], run.io)).toBe(0);
    expect(run.errors).toEqual([]);
    expect(linkIn(run.output)).toMatch(/^https:\/\/maps\.example\.test\/accept#secret=dz_link_/);
  });

  it("lists several admins and recovers the one whose number is typed, leaving the other alone", async () => {
    add("ada"); markOriginalAccount("ada", db); add("lin");
    const other = snapshot("ada"), run = asking(["2", ""]);
    expect(await runAdminRecover(["--data-dir", directory], run.io)).toBe(0);
    expect(run.output[0]).toBe('Several admins can get a new password:\n  1  "ada@example.test"\n  2  "lin@example.test"\n');
    expect(run.questions).toEqual(["Number: ", addressQuestion()]);
    expect(run.output[1]).toMatch(/^Account: "lin@example.test"\n/);
    expect(snapshot("ada")).toEqual(other);
  });

  it.each([["3"], ["0"], ["1.5"], ["lin@example.test"], [""], [null]])("refuses the admin answer %j without asking more or changing anything", async answer => {
    add("ada"); markOriginalAccount("ada", db); add("lin");
    const before = snapshot(), run = asking([answer]);
    expect(await runAdminRecover(["--data-dir", directory], run.io)).toBe(1);
    expect(run.errors).toEqual(["No admin chosen. No credentials changed.\n"]);
    expect(run.questions).toEqual(["Number: "]);
    expect(linkIn(run.output)).toBe(""); expect(snapshot()).toEqual(before);
  });

  it("ends without a link or a change when the input ends at the address", async () => {
    add("ada"); markOriginalAccount("ada", db);
    const before = snapshot(), run = asking([null]);
    expect(await runAdminRecover(["--data-dir", directory], run.io)).toBe(1);
    expect(run.errors).toEqual(["No address given. No credentials changed.\n"]);
    expect(run.output).toEqual([]); expect(snapshot()).toEqual(before);
  });

  it("asks nothing when the command line names the admin and the address", async () => {
    add("ada"); markOriginalAccount("ada", db); add("lin");
    const run = asking([]);
    expect(await runAdminRecover(["--data-dir", directory, "--origin", origin, "--email", "lin@example.test"], run.io)).toBe(0);
    expect(run.questions).toEqual([]); expect(run.output).toHaveLength(1);
    expect(run.output[0]).toMatch(/^Account: "lin@example.test"\n/);
  });

  it.each([[[]], [["--email", "ada@example.test"]]])("reads the store before asking anything, and refuses a missing one (%j)", async extra => {
    const run = asking([""]);
    expect(await runAdminRecover(["--data-dir", path.join(directory, "absent"), ...extra], run.io)).toBe(1);
    expect(run.questions).toEqual([]); expect(run.errors.join("")).toMatch(/^No setup-complete store found/);
  });

  it("never asks a caller that names the address: several admins without --email are refused as before", async () => {
    add("ada"); markOriginalAccount("ada", db); add("lin");
    const before = snapshot(), run = asking(["1"]);
    expect(await runAdminRecover(["--data-dir", directory, "--origin", origin], run.io)).toBe(1);
    expect(run.questions).toEqual([]); expect(run.output).toEqual([]);
    expect(run.errors).toEqual(["Several active admins exist. Select one with --email.\n"]);
    expect(snapshot()).toEqual(before);
  });

  it("refuses an instance with a sign-in service before asking anything", async () => {
    add("ada"); markOriginalAccount("ada", db); const before = snapshot();
    vi.stubEnv("DEZFIL_EXTERNAL_SIGN_IN_KEYS", "configured");
    const run = asking(["", ""]);
    expect(await runAdminRecover(["--data-dir", directory, "--email", "ada@example.test"], run.io)).toBe(1);
    expect(run.questions).toEqual([]); expect(run.errors.join("")).toMatch(/sign-in service/);
    expect(snapshot()).toEqual(before);
  });

  it("never asks when nobody can answer: a missing address is a usage error", async () => {
    add("ada"); markOriginalAccount("ada", db); const before = snapshot();
    const run = asking([""]);
    expect(await runAdminRecover(["--data-dir", directory], { ...run.io, canAsk: false })).toBe(1);
    expect(run.questions).toEqual([]); expect(run.errors.join("")).toMatch(/^Usage: reset-password /);
    expect(snapshot()).toEqual(before);
  });
});
