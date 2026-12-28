import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authenticateSession, createApiToken, issueSession, signOut } from "@/lib/auth/credentials";
import { signEveryoneOut } from "@/lib/auth/sign-out-everyone";
import { resetQueryInstance } from "@/lib/duckdb";
import { createMap } from "@/lib/map-service";
import { getAccount } from "@/lib/metadata/accounts";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { testAccountScope } from "@/lib/test-support/accounts";
import type { AssistantContext } from "./context";
import { pendingActions } from "./pending";
import type { ModelProvider } from "./provider";
import { stubProvider, type ScriptEntry } from "./providers/stub";
import { RECOVERY_LIMITS, jsonBytes } from "./recovery-data";
import { stopAccountAssistantWork } from "./retained-work";
import { AssistantRunStore, assistantRuns, type WaitingAction, type RunSnapshot } from "./runs";
import { dispatchAssistantTestRoute } from "./testing/route-dispatch";

/**
 * A waiting action says where it was asked and with which words, so that a
 * page can tell whether the question is its own and can show it with the
 * message that explains it. The message is the person's: only they read it,
 * and it goes when the request that carried it ends.
 */

const factory = vi.hoisted(() => ({ provider: null as ModelProvider | null }));
vi.mock("@/lib/assistant/factory", () => ({ createProvider: () => factory.provider }));

const origin = "http://127.0.0.1:3217";
let dir: string;
beforeEach(async () => {
  await mkdir(path.join(process.cwd(), ".claude"), { recursive: true });
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-waiting-action-"));
  vi.stubEnv("DEZFIL_DATA_DIR", dir); vi.stubEnv("PORT", "3217"); vi.stubEnv("ANTHROPIC_API_KEY", "fixture-never-sent");
  closeMetadataDb(); resetQueryInstance(); assistantRuns.resetForTests(); pendingActions.resetForTests();
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => dispatchAssistantTestRoute(input instanceof Request ? input : new Request(String(input), init)));
});
afterEach(async () => { closeMetadataDb(); resetQueryInstance(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); await rm(dir, { recursive: true, force: true }); });

function person(id: string) {
  const db = metadataDb(), scope = testAccountScope(db, id);
  const context = authenticateSession(issueSession(getAccount(id, db)!, db, Date.now()).secret, db)!;
  const token = createApiToken(context, "Route fixture", db).secret;
  const request = async (url: string, body?: unknown, signal?: AbortSignal, method = body === undefined ? "GET" : "POST") => dispatchAssistantTestRoute(new Request(origin + url, {
    method, signal, headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
  const call = (url: string, body?: unknown, method?: string) => request(url, body, undefined, method);
  return {
    scope, call,
    async ask(message: string, script: ScriptEntry[], context?: AssistantContext) {
      factory.provider = stubProvider(script);
      const { id: runId } = await (await call("/api/assistant/runs", {})).json() as { id: string };
      const response = await call("/api/assistant/messages", { runId, message, history: [], ...(context ? { context } : {}) });
      expect(response.status).toBe(200); await response.text();
      return runId;
    },
    async answer(pending: string, approved: boolean) {
      const response = await call("/api/assistant/messages", { resolution: { pending, approved } });
      expect(response.status).toBe(200); await response.text();
    },
    waiting: async () => (await (await call("/api/assistant/pending")).json() as { pending: WaitingAction[] }).pending,
    record: async (runId: string) => await (await call(`/api/assistant/runs/${runId}`)).json() as RunSnapshot,
  };
}
let seq = 0;
const deletes = (...ids: string[]): ScriptEntry => ({ text: "", toolCalls: ids.map((id) => ({ id: `call-${++seq}`, name: "delete_map", args: { id } })) });
const says = (text: string): ScriptEntry => ({ text, toolCalls: [] });
const onMap = (mapId: string): AssistantContext => ({ page: "builder", mapId, selectedLayerId: null });
/** Everything the server's memory holds of its requests, as text. */
const held = () => JSON.stringify([...(Reflect.get(globalThis, Symbol.for("dezfil.assistant-runs")) as { entries: Map<string, unknown> }).entries]);

describe("where an action was asked, and with which message", () => {
  it("names the map its message was sent from, whatever the action changes, in the list and in the record", async () => {
    const ada = person("ada"), here = createMap(ada.scope, "Here"), other = createMap(ada.scope, "Other");
    const runId = await ada.ask("Drop the other one", [deletes(other.id)], onMap(here.id));
    expect(await ada.waiting()).toEqual([expect.objectContaining({ runId, tool: "delete_map", mapId: here.id, message: "Drop the other one" })]);
    expect((await ada.record(runId)).pending).toMatchObject({ mapId: here.id, message: "Drop the other one" });
  });

  it("says none for a request that named no map", async () => {
    const ada = person("ada"), map = createMap(ada.scope, "Here");
    const runId = await ada.ask("Drop it", [deletes(map.id)]);
    expect(await ada.waiting()).toEqual([expect.objectContaining({ runId, mapId: null, message: "Drop it" })]);
  });

  it("keeps both through a second question of the same request", async () => {
    const ada = person("ada"), here = createMap(ada.scope, "Here"), b = createMap(ada.scope, "B"), c = createMap(ada.scope, "C");
    const runId = await ada.ask("Drop both", [deletes(b.id, c.id), says("Done.")], onMap(here.id));
    const [first] = await ada.waiting();
    await ada.answer(first.id, true);
    const [second] = await ada.waiting();
    expect(second.id).not.toBe(first.id);
    expect(second).toMatchObject({ runId, args: { id: c.id }, mapId: here.id, message: "Drop both" });
    await ada.answer(second.id, false);
    expect(await ada.waiting()).toEqual([]);
    expect(held()).not.toContain("Drop both");
  });

  it("is nobody else's to read", async () => {
    const ada = person("ada"), bea = person("bea"), here = createMap(ada.scope, "Here");
    const runId = await ada.ask("Only mine", [deletes(here.id)], onMap(here.id));
    expect(await bea.waiting()).toEqual([]);
    const refused = await bea.call(`/api/assistant/runs/${runId}`);
    expect(refused.status).toBe(404); expect(await refused.text()).not.toContain("Only mine");
  });
});

describe("the message goes when the request ends", () => {
  const SECRET = "words nobody needs any more";
  async function parked() {
    const ada = person("ada"), here = createMap(ada.scope, "Here");
    const runId = await ada.ask(SECRET, [deletes(here.id), says("As you wish.")], onMap(here.id));
    const [{ id }] = await ada.waiting();
    expect(held()).toContain(SECRET);
    return { ada, runId, id };
  }
  const gone = async ({ ada, runId }: Awaited<ReturnType<typeof parked>>) => {
    expect(await ada.waiting()).toEqual([]);
    const record = await ada.record(runId);
    expect(record.pending).toBeUndefined();
    expect(record.confirmations).toHaveLength(1);
    expect(JSON.stringify(record)).not.toContain(SECRET);
    expect(held()).not.toContain(SECRET);
  };
  it.each([true, false])("answered, approved: %s", async (approved) => { const run = await parked(); await run.ada.answer(run.id, approved); await gone(run); });
  it("stopped or cancelled", async () => { const run = await parked(); expect((await run.ada.call(`/api/assistant/runs/${run.runId}`, undefined, "DELETE")).status).toBe(200); await gone(run); });
  it("replaced by a new message", async () => {
    const run = await parked();
    factory.provider = stubProvider([says("Hello.")]);
    const { id: runId } = await (await run.ada.call("/api/assistant/runs", {})).json() as { id: string };
    await (await run.ada.call("/api/assistant/messages", { runId, message: "Something else", history: [], supersedes: run.id })).text();
    await gone(run);
  });
  it("ended by Sign everyone out", async () => {
    const run = await parked();
    const db = metadataDb(); testAccountScope(db, "owner"); db.prepare("UPDATE accounts SET is_admin = 1 WHERE id = 'owner'").run();
    signEveryoneOut(authenticateSession(issueSession(getAccount("owner", db)!, db, Date.now()).secret, db)!, db);
    const ada = person("ada");
    await gone({ ...run, ada });
  });
  it("ended by a changed key", async () => { const run = await parked(); stopAccountAssistantWork("ada", "key_changed"); await gone(run); });
  it("not by one session signing out: the action waits on, with its message", async () => {
    const run = await parked(), db = metadataDb();
    signOut(authenticateSession(issueSession(getAccount("ada", db)!, db, Date.now()).secret, db)!, db);
    expect(await person("ada").waiting()).toEqual([expect.objectContaining({ id: run.id, message: SECRET })]);
  });
});

describe("what the message costs", () => {
  const LONG = "ö".repeat(60 * 1024);
  const scope = () => testAccountScope(metadataDb(), "ada");
  function waiting(store: AssistantRunStore, args: Record<string, unknown>) {
    const id = store.reserve(scope()).id;
    store.bind(scope(), id, { message: LONG }, { mapId: "map-1", message: LONG });
    store.record(scope(), id, { type: "confirm_required", id: "gate", tool: "delete_map", args });
    return id;
  }
  it("a long message refuses nothing that fits without it, live or ended", () => {
    const store = new AssistantRunStore();
    // Within a kibibyte of the live bound without the message, far over it with it counted.
    const id = waiting(store, { note: "x".repeat(RECOVERY_LIMITS.liveBytes - 1024) });
    const live = store.read(scope(), id);
    expect(live.pending).toMatchObject({ mapId: "map-1", message: LONG });
    expect(live.incomplete).toBe(false);
    store.release(scope(), id);
    const ended = store.read(scope(), id);
    expect(ended.state).toBe("interrupted");
    expect(jsonBytes(ended)).toBeLessThanOrEqual(RECOVERY_LIMITS.receiptBytes);
    expect(JSON.stringify(ended)).not.toContain("öö");
  });
});
