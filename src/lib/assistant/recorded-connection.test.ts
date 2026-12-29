import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as pendingHandler } from "@/app/api/assistant/pending/route";
import { GET as recordHandler } from "@/app/api/assistant/runs/[id]/route";
import { POST as reserveHandler } from "@/app/api/assistant/runs/route";
import { POST as messageHandler } from "@/app/api/assistant/messages/route";
import { connectionPassword, insertConnection, listConnections } from "@/lib/metadata/connections";
import { closeMetadataDb } from "@/lib/metadata/db";
import { resetSecretKeyCache } from "@/lib/secrets";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import { buildTools } from "@/lib/tools/tools";
import { authenticatedRoute } from "./testing/account";
import { dispatchAssistantTestRoute } from "./testing/route-dispatch";
import type { AssistantEvent } from "./loop";
import { pendingActions } from "./pending";
import type { ModelProvider } from "./provider";
import { stubProvider } from "./providers/stub";
import { GIVEN, recordedArguments } from "./recorded-arguments";
import { assistantRuns, type RunSnapshot, type WaitingAction } from "./runs";

/**
 * A database's password, and the connection string that can hold it, given to
 * the embedded assistant: the call goes out with them, and everything the
 * server forms about the call says that they were given and not what they are.
 * Through the shipped routes, with the page loaded again before the answer.
 */
const factory = vi.hoisted(() => ({ provider: null as ModelProvider | null }));
vi.mock("@/lib/assistant/factory", () => ({ createProvider: () => factory.provider }));
const source = vi.hoisted(() => ({ test: vi.fn() }));
vi.mock("@/lib/postgis/access", async (original) => ({ ...await original<typeof import("@/lib/postgis/access")>(), testConnection: source.test }));

const ORIGIN = "http://localhost:3201";
const SECRET = "SEEDED-PASSWORD-0001";
const URL_GIVEN = `postgres://reader:${SECRET}@db.example.org:6543/gis?sslmode=require`;
const FIELDS = { host: "db.example.org", port: 6543, database: "gis", username: "reader" };
const [reserve, message, record, waiting] = [reserveHandler, messageHandler, recordHandler, pendingHandler].map((handler) => authenticatedRoute(handler as Parameters<typeof authenticatedRoute>[0]));

let dir: string;
let sent: { method: string; path: string; body: unknown }[];
let logged: string[];
beforeEach(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-recorded-connection-"));
  vi.stubEnv("DEZFIL_DATA_DIR", dir); vi.stubEnv("ANTHROPIC_API_KEY", "fixture-never-sent");
  closeMetadataDb(); resetSecretKeyCache(); assistantRuns.resetForTests(); pendingActions.resetForTests();
  insertConnection(testAccountScope(), { id: "saved", name: "City", ...FIELDS, password: "stored-secret", ssl: true, sslVerify: false });
  source.test.mockReset().mockResolvedValue({ serverVersion: "fixture", postgisVersion: "fixture" });
  sent = []; logged = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation((...parts) => { logged.push(parts.map(String).join(" ")); });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(String(input), init);
    sent.push({ method: request.method, path: new URL(request.url).pathname, body: await request.clone().json().catch(() => null) });
    return dispatchAssistantTestRoute(testAccountRequest(request));
  });
});
afterEach(async () => {
  vi.unstubAllGlobals(); vi.restoreAllMocks(); assistantRuns.resetForTests(); pendingActions.resetForTests();
  closeMetadataDb(); resetSecretKeyCache(); vi.unstubAllEnvs(); await rm(dir, { recursive: true, force: true });
});

const request = (at: string, body?: unknown) => testAccountRequest(new Request(ORIGIN + at, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
async function events(response: Response): Promise<AssistantEvent[]> {
  expect(response.status).toBe(200);
  return (await response.text()).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as AssistantEvent);
}
/** One message to an assistant that makes this call, up to its question or its end. */
async function ask(name: string, args: Record<string, unknown>, context?: unknown) {
  factory.provider = stubProvider([{ text: "", toolCalls: [{ id: randomUUID(), name, args }] }, { text: "Done.", toolCalls: [] }]);
  const { id } = await (await reserve(request("/api/assistant/runs", {}))).json() as { id: string };
  const asked = await events(await message(request("/api/assistant/messages", { runId: id, message: "Connect our database", ...(context ? { context } : {}) })));
  return { id, asked };
}
const stored = async (id: string) => await (await record(request(`/api/assistant/runs/${id}`), { params: Promise.resolve({ id }) })).json() as RunSnapshot;
/** What a page that was loaded again finds waiting, and its answer. */
const found = async () => ((await (await waiting(request("/api/assistant/pending"))).json()) as { pending: WaitingAction[] }).pending;
const answer = async (pending: string, approved: boolean) => events(await message(request("/api/assistant/messages", { resolution: { pending, approved } })));
const writes = () => sent.filter(({ method }) => method !== "GET");
function hidden(...formed: unknown[]) {
  expect(JSON.stringify(formed)).not.toContain(SECRET);
  expect(logged.join("\n")).not.toContain(SECRET);
}

const ASKING: [string, string, Record<string, unknown>, Record<string, unknown>][] = [
  ["a new connection by URL", "create_postgis_connection", { name: "New", url: URL_GIVEN }, { name: "New", url: GIVEN }],
  ["a new connection by its fields", "create_postgis_connection", { name: "New", ...FIELDS, password: SECRET }, { name: "New", ...FIELDS, password: GIVEN }],
  ["a new connection by both", "create_postgis_connection", { name: "New", url: URL_GIVEN, password: SECRET }, { name: "New", url: GIVEN, password: GIVEN }],
  ["a change by URL", "update_postgis_connection", { id: "saved", url: URL_GIVEN.replace("/gis", "/next") }, { id: "saved", url: GIVEN, ...FIELDS, database: "next" }],
  ["a change by a field and the password", "update_postgis_connection", { id: "saved", port: 7654, password: SECRET }, { id: "saved", ...FIELDS, port: 7654, password: GIVEN }],
];

describe("a connection's password and URL, given to the embedded assistant", () => {
  it.each(ASKING)("are sent as given and recorded as given only: %s", async (_what, name, args, shown) => {
    const { id, asked } = await ask(name, args);
    const question = asked.find((event) => event.type === "confirm_required");
    expect(question).toMatchObject({ tool: name, args: shown });
    const [action, ...more] = await found();
    expect(more).toEqual([]);
    expect(action).toMatchObject({ runId: id, args: shown });
    expect(writes()).toEqual([]);
    hidden(asked, action, await stored(id));

    const done = await answer(action.id, true);
    expect(done).toContainEqual(expect.objectContaining({ type: "tool_call", tool: name, args: shown }));
    expect(done).toContainEqual(expect.objectContaining({ type: "tool_result", tool: name, ok: true }));
    const receipt = await stored(id);
    expect(receipt.actions).toEqual([expect.objectContaining({ tool: name, args: shown, status: "succeeded" })]);
    expect(receipt.confirmations).toEqual([expect.objectContaining({ decision: "approved", args: shown })]);
    hidden(done, receipt);

    const { id: _id, ...body } = args;
    void _id;
    expect(writes()).toEqual([expect.objectContaining({ body: expect.objectContaining(body) })]);
    const connection = listConnections(testAccountScope()).find((one) => one.name === (args.name ?? "City"))!;
    expect(connectionPassword(testAccountScope(), connection.id)).toBe(SECRET);
  });

  it.each(ASKING)("are not repeated by a declined call: %s", async (_what, name, args, shown) => {
    const { id } = await ask(name, args);
    const done = await answer((await found())[0].id, false);
    expect(done).toContainEqual(expect.objectContaining({ type: "tool_result", tool: name, ok: false, args: shown }));
    expect(writes()).toEqual([]);
    hidden(done, await stored(id));
  });

  it("are recorded as given only where nothing is asked first", async () => {
    const { id, asked } = await ask("update_postgis_connection", { id: "saved", password: SECRET });
    const shown = { id: "saved", password: GIVEN };
    expect(asked).toContainEqual(expect.objectContaining({ type: "tool_call", args: shown }));
    expect((await stored(id)).actions).toEqual([expect.objectContaining({ args: shown, status: "succeeded" })]);
    expect(connectionPassword(testAccountScope(), "saved")).toBe(SECRET);
    hidden(asked, await stored(id));
  });

  it.each<[string, string, Record<string, unknown>, Record<string, unknown>, unknown?]>([
    ["with a URL that cannot be read", "create_postgis_connection", { name: "New", url: `${URL_GIVEN}&sslmode=verify-ca` }, { name: "New", url: GIVEN }],
    ["with a list for a password", "create_postgis_connection", { name: "New", ...FIELDS, password: [SECRET] }, { name: "New", ...FIELDS, password: GIVEN }],
    ["with the URL under a name the operation does not have", "create_postgis_connection", { name: "New", connection_string: URL_GIVEN }, { name: "New", connection_string: GIVEN }],
    ["for an operation that does not exist", "create_connection", { name: "New", url: URL_GIVEN, password: SECRET }, { name: "New", url: GIVEN, password: GIVEN }],
    ["for an operation the page does not let it use", "create_postgis_connection", { name: "New", url: URL_GIVEN }, { name: "New", url: GIVEN }, { page: "sql", draft: "SELECT 1;", selection: null, lastExecution: null }],
  ])("are not repeated by a call refused before it is sent, %s", async (_what, name, args, shown, context) => {
    const { id, asked } = await ask(name, args, context);
    expect(asked).toContainEqual(expect.objectContaining({ type: "tool_result", tool: name, ok: false, outcome: "refused", args: shown }));
    expect(writes()).toEqual([]);
    hidden(asked, await stored(id), await found());
  });

  it("read as nothing given where nothing is", () => {
    const update = buildTools().find((tool) => tool.name === "update_postgis_connection");
    const kept = { id: "saved", name: "City", password: "", url: null };
    expect(recordedArguments(kept, update)).toBe(kept);
  });
});

describe("the arguments an operation never gives back", () => {
  const TAKEN = {
    change_password: ["currentPassword", "password"], create_postgis_connection: ["url", "password"],
    update_account: ["currentPassword"], update_postgis_connection: ["url", "password"],
  };
  const offered = buildTools().filter((tool) => !tool.effects.keptFromAssistant);
  const writeOnly = (schema: unknown) => (schema as { writeOnly?: boolean }).writeOnly === true;

  it("are declared write-only, and recorded as given only", () => {
    const named = offered.map((tool) => ({ tool, keys: Object.entries(tool.inputSchema.properties).filter(([, schema]) => writeOnly(schema)).map(([key]) => key) })).filter(({ keys }) => keys.length);
    expect(Object.fromEntries(named.map(({ tool, keys }) => [tool.name, keys]))).toEqual(TAKEN);
    for (const { tool, keys } of named) for (const key of keys) {
      expect(recordedArguments({ [key]: SECRET, name: "City" }, tool)).toMatchObject({ [key]: GIVEN });
    }
  });

  it("are not named password, secret or credential anywhere without the declaration", () => {
    const undeclared = offered.flatMap((tool) => Object.entries(tool.inputSchema.properties)
      .filter(([key, schema]) => /^(current)?password$|secret|credential/i.test(key) && !writeOnly(schema)).map(([key]) => `${tool.name}.${key}`));
    expect(undeclared).toEqual([]);
  });
});
