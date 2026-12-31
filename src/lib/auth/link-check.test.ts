import type { Database } from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/auth/link/route";
import { socketRequest } from "@/lib/assistant/testing/socket-request";
import { insertAccount } from "@/lib/metadata/accounts";
import { insertLink, insertSession } from "@/lib/metadata/auth-credentials";
import * as metadata from "@/lib/metadata/db";
import { askAboutLink } from "./entry";
import { signInLinkWorks } from "./link-check";
import { isLinkSecret, issueLink, newSecret, secretHash } from "./link-issuance.mjs";
import { redeemSignInLink } from "./links";

/**
 * Whether a sign-in link works, asked before anyone types a password: the
 * same answer as redeeming gives at that moment, one answer for every kind of
 * no, and nothing written, not even the tidying that redeeming does.
 */

const ORIGIN = "http://instance.test", DAY = 86_400_000;
const PASSWORD = "field notebooks at dawn";
/** Refused as too short, and only once the link was found to work. */
const TOO_SHORT = "short";
let db: Database;
beforeEach(() => { db = metadata.open(":memory:"); vi.spyOn(metadata, "metadataDb").mockReturnValue(db); });
afterEach(() => { vi.restoreAllMocks(); db.close(); });

let made = 0;
function person(status: "invited" | "active" | "deactivated" = "invited") {
  const id = `person-${made += 1}`;
  insertAccount({ id, name: id, email: `${id}@example.test`, passwordHash: null, isAdmin: false, status, now: new Date().toISOString() }, db);
  return id;
}
const issue = (id: string, at = Date.now()) => db.transaction(() => issueLink(id, "invite", db, at)).immediate().secret;
const setStatus = (id: string, status: string) => db.prepare("UPDATE accounts SET status = ? WHERE id = ?").run(status, id);
/** What a deletion leaves of an account: its id and SQL name. */
const erase = (id: string) => db.prepare(`UPDATE accounts SET status = 'deleted', name = NULL, email = NULL, password_hash = NULL, is_admin = NULL,
  created_at = NULL, updated_at = NULL, last_sign_in_at = NULL WHERE id = ?`).run(id);

/** Every way a link does not work, and the secret somebody would hold. */
const DEAD: [string, () => string | Promise<string>][] = [
  ["used", async () => { const secret = issue(person()); await redeemSignInLink(secret, PASSWORD, db); return secret; }],
  ["expired", () => issue(person(), Date.now() - 7 * DAY)],
  ["replaced by a newer one", () => { const id = person(), secret = issue(id); issue(id); return secret; }],
  ["of a deactivated person", () => { const id = person(), secret = issue(id); setStatus(id, "deactivated"); return secret; }],
  ["of a person being deleted", () => { const id = person(), secret = issue(id); setStatus(id, "deleting"); return secret; }],
  ["of a deleted person", () => { const id = person(), secret = issue(id); erase(id); return secret; }],
  ["tidied away", () => { const secret = issue(person()); db.prepare("DELETE FROM auth_links").run(); return secret; }],
  ["never issued", () => newSecret("link")],
  ["half of one", () => issue(person()).slice(0, 24)],
  ["one with something after it", () => `${issue(person())}\n`],
  ["another kind of secret", () => newSecret("token")],
  ["nothing", () => ""],
];

const ask = (body: unknown, headers: Record<string, string> = {}) => POST(socketRequest(new Request(`${ORIGIN}/api/auth/link`, {
  method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body),
})));
const redeeming = (secret: string, at?: number) => redeemSignInLink(secret, TOO_SHORT, db, at).then(() => "accepted", (error: { code?: string }) => error.code);

describe("a sign-in link's question", () => {
  it("says yes to a link that works and whose account it opens, for whom it is new and for whom it is a reset, and spends nothing", async () => {
    for (const status of ["invited", "active"] as const) {
      const secret = issue(person(status)), before = db.serialize();
      const response = await ask({ secret });
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(`{"usable":true,"email":"person-${made}@example.test"}`);
      expect(db.serialize()).toEqual(before);
      expect((await redeemSignInLink(secret, PASSWORD, db)).secret).toBeTruthy();
    }
  });

  it("gives every kind of no the same answer, byte for byte, its headers too", async () => {
    const answers = new Map<string, string[]>();
    for (const [kind, secretOf] of DEAD) {
      const response = await ask({ secret: await secretOf() });
      const answer = JSON.stringify([response.status, [...response.headers], await response.text()]);
      answers.set(answer, [...answers.get(answer) ?? [], kind]);
    }
    expect([...answers.values()]).toEqual([DEAD.map(([kind]) => kind)]);
    expect([...answers.keys()]).toEqual([JSON.stringify([200, [["cache-control", "private, no-store"], ["content-type", "application/json"]], '{"usable":false}'])]);
  });

  it("does the same work for every link that was issued, whatever ended it", async () => {
    const work = new Map<string, string[]>(), issued = DEAD.slice(0, 6);
    for (const [kind, secretOf] of issued) {
      const secret = await secretOf(), reads = vi.spyOn(db, "prepare");
      expect(signInLinkWorks(secret, db)).toBe(false);
      const done = JSON.stringify(reads.mock.calls);
      reads.mockRestore();
      work.set(done, [...work.get(done) ?? [], kind]);
    }
    expect([...work.values()]).toEqual([issued.map(([kind]) => kind)]);
    expect(JSON.parse([...work.keys()][0])).toHaveLength(2);
  });

  it.each(DEAD)("agrees with redeeming about a link that is %s", async (_kind, secretOf) => {
    const secret = await secretOf();
    expect([signInLinkWorks(secret, db), await redeeming(secret)]).toEqual([false, "invalid_link"]);
  });

  it("agrees with redeeming to the millisecond a link ends", async () => {
    const start = Date.parse("2026-01-01T00:00:00Z"), secret = issue(person(), start), end = start + 7 * DAY;
    for (const [at, works] of [[start, true], [end - 1, true], [end, false], [end + 1, false]] as const) {
      expect([at, signInLinkWorks(secret, db, at), await redeeming(secret, at)]).toEqual([at, works, works ? "weak_password" : "invalid_link"]);
    }
  });

  it("follows a link that dies while the password is worked on: redeeming looks again, and refuses", async () => {
    for (const dies of [(id: string) => { issue(id); }, (id: string) => { setStatus(id, "deactivated"); }, (_id: string, secret: string) => redeemSignInLink(secret, "paper cranes at sunrise", db)]) {
      const id = person(), secret = issue(id);
      expect(signInLinkWorks(secret, db)).toBe(true);
      const redeemed = redeemSignInLink(secret, PASSWORD, db).then(() => "accepted", (error: { code?: string }) => error.code);
      // The other one started later and may finish later: one of the two is refused.
      const other = await dies(id, secret)?.then(() => "accepted", (error: { code?: string }) => error.code);
      expect(signInLinkWorks(secret, db)).toBe(false);
      expect([await redeemed, other].filter(outcome => outcome !== undefined).sort()).toEqual(other === undefined ? ["invalid_link"] : ["accepted", "invalid_link"]);
    }
  });
});

describe("what the question leaves alone", () => {
  /** Links and a session that the next tidying takes away, which is due: nothing has tidied this store yet. */
  function dueForTidying() {
    const id = person("active"), long = Date.now() - 40 * DAY;
    for (let i = 0; i < 20; i += 1) insertLink({ id: `old-${i}`, account_id: id, kind: "reset", secret_hash: secretHash(`old-${i}`), created_at: long, expires_at: long + DAY, consumed_at: null, revoked_at: null }, db);
    insertSession({ id: "old", account_id: id, secret_hash: secretHash("old"), created_at: long, expires_at: long + DAY, last_used_at: long, revoked_at: null }, db);
    return issue(id, long);
  }

  it("the store, through a thousand questions with expired links in it that are due for tidying", async () => {
    const expired = dueForTidying(), living = issue(person()), before = db.serialize();
    for (let i = 0; i < 1_000; i += 1) {
      const [secret, usable] = [[expired, false], [living, true], [newSecret("link"), false], ["half", false]][i % 4] as [string, boolean];
      expect(await (await ask({ secret })).json()).toEqual(usable ? { usable, email: `person-${made}@example.test` } : { usable });
    }
    expect(db.serialize().equals(before)).toBe(true);
    // They were due: redeeming, which is refused here too, tidies them on its way.
    expect(await redeeming(expired)).toBe("invalid_link");
    expect(db.prepare("SELECT count(*) AS count FROM auth_links WHERE id LIKE 'old-%'").get()).toEqual({ count: 0 });
  });

  it("a store that takes no writes still answers", async () => {
    const expired = dueForTidying(), living = issue(person());
    db.pragma("query_only = ON");
    expect(await (await ask({ secret: living })).json()).toMatchObject({ usable: true });
    expect(await (await ask({ secret: expired })).json()).toEqual({ usable: false });
  });

  it("the session of whoever asks", async () => {
    const id = person("active"), now = Date.now(), session = newSecret("session");
    insertSession({ id: "live", account_id: id, secret_hash: secretHash(session), created_at: now - DAY, expires_at: now + DAY, last_used_at: now - DAY, revoked_at: null }, db);
    const secret = issue(person()), before = db.serialize();
    const response = await ask({ secret }, { cookie: `dezfil_session=${session}` });
    expect(await response.json()).toMatchObject({ usable: true });
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(db.serialize().equals(before)).toBe(true);
  });
});

describe("when nothing is known", () => {
  it("answers a text that cannot be a secret without opening the store", async () => {
    vi.mocked(metadata.metadataDb).mockImplementation(() => { throw new Error("The store was opened."); });
    for (const secret of ["", "half", newSecret("link").slice(0, -1), `${newSecret("link")}x`, newSecret("session"), "dz_link_\u{1F5FA}"]) {
      expect(await (await ask({ secret })).json(), secret).toEqual({ usable: false });
    }
  });

  it("answers an error, never a no, when the store cannot be read, and tells nobody the secret", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const secret = issue(person());
    db.exec("ALTER TABLE auth_links RENAME TO auth_links_gone");
    const response = await ask({ secret }), text = await response.text();
    expect(response.status).toBe(500);
    expect(JSON.parse(text).error.code).toBe("internal");
    expect(text).not.toContain("usable");
    expect(logged).toHaveBeenCalled();
    for (const said of [text, ...logged.mock.calls.flat().map(part => part instanceof Error ? `${part.message} ${part.stack}` : String(part))]) {
      expect(said).not.toContain(secret);
      expect(said).not.toContain(secretHash(secret));
    }
  });

  it("knows the form of a secret from the one that makes them", () => {
    for (let i = 0; i < 50; i += 1) expect(isLinkSecret(newSecret("link"))).toBe(true);
    for (const kind of ["session", "token"] as const) expect(isLinkSecret(newSecret(kind))).toBe(false);
  });
});

describe("who may ask, and with what", () => {
  it.each([["another site's page", { origin: "https://elsewhere.test" }], ["a caller that names no origin", { origin: "" }]])("refuses %s before it reads the body", async (_who, headers) => {
    const request = socketRequest(new Request(`${ORIGIN}/api/auth/link`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: "{}" }));
    const body = vi.spyOn(request, "body", "get");
    const response = await POST(request);
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe("forbidden");
    expect(body).not.toHaveBeenCalled();
  });

  it("looks where a call comes from itself too, before the body, should the gate before it ever let one through", async () => {
    const request = new Request(`${ORIGIN}/api/auth/link`, { method: "POST", headers: { origin: "https://elsewhere.test", "content-type": "application/json" }, body: "{}" });
    const body = vi.spyOn(request, "body", "get");
    expect((await askAboutLink(socketRequest(request))).status).toBe(403);
    expect(body).not.toHaveBeenCalled();
  });

  it.each([["no secret", {}], ["a secret that is no text", { secret: 7 }], ["more than the secret", { secret: "half", password: PASSWORD }], ["no JSON", "secret=half"]])("refuses %s as a request it cannot read, which is no answer about a link", async (_what, body) => {
    const response = await ask(body), text = await response.text();
    expect(response.status).toBe(400);
    expect(JSON.parse(text).error.code).toBe("invalid_request");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("takes a small body only", async () => {
    const response = await ask({ secret: "x".repeat(65_536) });
    expect(response.status).toBe(413);
    expect((await response.json()).error.code).toBe("request_body_too_large");
  });
});
