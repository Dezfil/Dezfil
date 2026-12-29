import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import type { DuckDBConnection } from "@duckdb/node-api";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import {
  ASKED, MODES_TOGETHER, NOT_ASKED, OWN_CHOICE_REFUSED, REFUSED, SAVED_AS, SECRETS, STARTS, STRING_FORMS, outcomeOf, tableCases, withMode,
  type Start, type StringForm,
} from "@/lib/test-support/connection-string-cases";

const io = vi.hoisted(() => ({ run: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/duckdb", () => ({
  withConnection: async (work: (conn: DuckDBConnection) => Promise<unknown>) =>
    work({ run: io.run, runAndReadAll: io.read } as unknown as DuckDBConnection),
}));
vi.mock("@/lib/net/egress", async (original) => ({
  ...await original<typeof import("@/lib/net/egress")>(), resolveAllowed: async () => ["2001:4860:4860::8888"],
}));
import { POST } from "@/app/api/connections/postgis/route";
import { PATCH } from "@/app/api/connections/postgis/[id]/route";
import { insertConnection } from "@/lib/metadata/connections";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { testClient } from "@/lib/mcp/test-client";
import { resetSecretKeyCache } from "@/lib/secrets";

/**
 * A connection string that asks for channel binding, through the real routes
 * and through the agents' tool: the same table as the reader's, what is said
 * about what was left out, and what never comes back.
 */
const forms = Object.keys(STRING_FORMS) as StringForm[];
const rows = () => metadataDb().prepare("SELECT * FROM pg_connections ORDER BY id").all() as { ssl: number; ssl_verify: number }[];
const attached = () => io.run.mock.calls.map(([sql]) => String(sql)).filter((sql) => sql.startsWith("ATTACH "));
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(process.cwd(), ".tmp-channel-binding-"));
  vi.stubEnv("DEZFIL_DATA_DIR", dir);
  closeMetadataDb(); resetSecretKeyCache();
  io.run.mockReset().mockResolvedValue(undefined);
  io.read.mockReset().mockResolvedValue({ getRowObjects: () => [{ v: "fixture-version" }] });
});
afterEach(() => { vi.unstubAllGlobals(); closeMetadataDb(); resetSecretKeyCache(); vi.unstubAllEnvs(); vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true }); });

type Answer = { refused: boolean; body: Record<string, unknown> };
type Send = (start: Start, input: Record<string, unknown>) => Promise<Answer>;
const params = { params: Promise.resolve({ id: "saved" }) };
const send: Send = async (start, input) => {
  const request = testAccountRequest(new Request("http://localhost/api/connections/postgis", { method: "POST", body: JSON.stringify({ name: "City", ...input }) }));
  const response = start === "new" ? await POST(request) : await PATCH(request, params);
  return { refused: response.status >= 400, body: await response.json() };
};
/** The same requests as an agent makes them. */
async function throughTool(work: (send: Send) => Promise<void>) {
  const client = await testClient(async (request) => {
    const authenticated = testAccountRequest(request);
    return request.method === "POST" ? POST(authenticated) : PATCH(authenticated, params);
  });
  try {
    await work(async (start, input) => {
      const result = await client.callTool({
        name: `${start === "new" ? "create" : "update"}_postgis_connection`, arguments: { name: "City", ...(start === "new" ? {} : { id: "saved" }), ...input },
      });
      return { refused: result.isError === true, body: JSON.parse((result.content as { text: string }[])[0].text) };
    });
  } finally { await client.close(); }
}
const callers: [string, (work: (send: Send) => Promise<void>) => Promise<void>][] = [["the API", (work) => work(send)], ["the agents' tool", throughTool]];

function begin(start: Start) {
  metadataDb().prepare("DELETE FROM pg_connections").run();
  io.run.mockClear();
  if (start !== "new") {
    insertConnection(testAccountScope(), { id: "saved", name: "Prior", host: "prior.example.org", port: 5432, database: "prior", username: "prior", password: "stored-secret", ...SAVED_AS[start] });
  }
  return rows();
}

describe.each(callers)("a connection string through %s", (_caller, through) => {
  it.each(forms)("holds the written table, as %s", (form) => through(async (send) => {
    for (const asked of [true, false]) {
      // One spelling per cell, each in its turn: the reader's test has every pair.
      const spellings = asked ? ASKED : NOT_ASKED;
      for (const [at, one] of tableCases(asked).entries()) {
        const before = begin(one.start);
        const url = STRING_FORMS[form](withMode(one.mode, spellings[Math.floor(at / STARTS.length) % spellings.length]));
        const { refused, body } = await send(one.start, { url, ...one.own });
        const note = JSON.stringify(one);
        expect(refused ? "x" : outcomeOf(body as { ssl: boolean; sslVerify: boolean }), note).toBe(one.outcome);
        if (refused) {
          expect(rows(), note).toEqual(before);
          expect(attached(), note).toEqual([]);
          for (const secret of SECRETS) expect(JSON.stringify(body)).not.toContain(secret);
          continue;
        }
        // What is answered, what is saved and how the database is reached agree.
        expect(rows().map((row) => outcomeOf({ ssl: row.ssl === 1, sslVerify: row.ssl_verify === 1 })), note).toEqual([one.outcome]);
        expect(attached(), note).toHaveLength(1);
        expect(attached()[0], note).toContain(`sslmode=${{ V: "verify-full", S: "require", "-": "prefer" }[one.outcome as "V" | "S" | "-"]} `);
        expect(attached()[0]).not.toContain("channel_binding");
        expect(body.leftOut, note).toEqual(asked ? ["channel_binding=require"] : undefined);
        expect(JSON.stringify(body)).not.toContain("fixture-pasted-secret");
      }
    }
  }), 120_000);

  it.each(forms)("saves a new connection as the modes in its string come to, as %s", (form) => through(async (send) => {
    for (const { string, row } of MODES_TOGETHER) {
      begin("new");
      const { body } = await send("new", { url: STRING_FORMS[form](string) });
      const { outcome } = tableCases(false).find((one) => one.mode === row[form] && one.start === "new")!;
      expect(outcomeOf(body as { ssl: boolean; sslVerify: boolean }), JSON.stringify(string)).toBe(outcome);
      expect(rows().map((one) => outcomeOf({ ssl: one.ssl === 1, sslVerify: one.ssl_verify === 1 }))).toEqual([outcome]);
    }
  }));

  it.each(forms)("says why it refuses, reaches nothing and repeats nothing, as %s", (form) => through(async (send) => {
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    const asking = { string: ASKED[0], says: OWN_CHOICE_REFUSED };
    for (const start of STARTS) {
      for (const { string, says, own } of [...REFUSED.map((one) => ({ ...one, own: {} })), { ...asking, own: { ssl: false } }, { ...asking, own: { sslVerify: false } }]) {
        const before = begin(start);
        const { refused, body } = await send(start, { url: STRING_FORMS[form](string), ...own });
        expect(refused).toBe(true);
        expect(body).toEqual({ error: { code: "invalid_request", message: says } });
        expect(rows()).toEqual(before);
        expect(attached()).toEqual([]);
      }
    }
    const logged = JSON.stringify(logs.map((log) => log.mock.calls));
    for (const secret of SECRETS) expect(logged).not.toContain(secret);
  }), 60_000);

  it("names what was left out for a change that only renames, too", () => through(async (send) => {
    begin("checked");
    metadataDb().prepare("UPDATE pg_connections SET host = 'pasted.example.org', port = 6543, database = 'next', username = 'pasted'").run();
    const { body } = await send("checked", { name: "Renamed", url: STRING_FORMS.URL(ASKED[0]), password: "stored-secret" });
    expect(attached()).toEqual([]);
    expect(body).toMatchObject({ name: "Renamed", ssl: true, sslVerify: true, leftOut: ["channel_binding=require"] });
  }));

  it("names the way in the help when the certificate check then fails, and today's help without such a string", () => through(async (send) => {
    for (const start of ["new", "SSL alone"] as const) for (const [mode, help] of [
      ["channel_binding=require", "take channel_binding=require out of the URL. The certificate check can be turned off after that."],
      ["sslmode=verify-full", "you can turn the certificate check off."],
    ]) {
      const before = begin(start);
      io.run.mockImplementation(async (sql: string) => {
        if (sql.startsWith("ATTACH ")) throw new Error("connection to server failed: SSL error: certificate verify failed");
      });
      const { body } = await send(start, { url: `postgres://pasted:fixture-pasted-secret@pasted.example.org/next?${mode}` });
      const { error } = body as { error: { code: string; message: string } };
      expect(error.code).toBe("connection_failed");
      expect(error.message).toMatch(/^The server's certificate is not one a trusted authority issued for this host, so no user name or password was sent\./);
      expect(error.message.endsWith(help), error.message).toBe(true);
      expect(rows()).toEqual(before);
    }
  }));
});
