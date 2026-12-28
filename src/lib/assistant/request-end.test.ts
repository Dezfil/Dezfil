import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { resetQueryInstance } from "@/lib/duckdb";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { testAccountScope } from "@/lib/test-support/accounts";
import type { AssistantEvent } from "./loop";
import { pendingActions } from "./pending";
import type { ModelProvider } from "./provider";
import { RECOVERY_LIMITS, compactReceipt, jsonBytes } from "./recovery-data";
import { assistantWorkForTests } from "./retained-work";
import { runStream } from "./run-stream";
import { AssistantRunStore, assistantRuns, type RunReceipt } from "./runs";
import { askingPerson, callsTools, onMap, says } from "./testing/asking-person";
import { dispatchAssistantTestRoute } from "./testing/route-dispatch";

/**
 * A request always comes to its end: its record is kept however long the
 * words in it are, and whoever waits for its work, such as a change of
 * password, is never left waiting.
 */

const factory = vi.hoisted(() => ({ provider: null as ModelProvider | null }));
vi.mock("@/lib/assistant/factory", () => ({ createProvider: () => factory.provider }));

const origin = "http://127.0.0.1:3219";
let dir: string;
beforeEach(async () => {
  await mkdir(path.join(process.cwd(), ".claude"), { recursive: true });
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-request-end-"));
  vi.stubEnv("DEZFIL_DATA_DIR", dir); vi.stubEnv("PORT", "3219"); vi.stubEnv("ANTHROPIC_API_KEY", "fixture-never-sent");
  closeMetadataDb(); resetQueryInstance(); assistantRuns.resetForTests(); pendingActions.resetForTests();
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => dispatchAssistantTestRoute(input instanceof Request ? input : new Request(String(input), init)));
});
afterEach(async () => { vi.restoreAllMocks(); closeMetadataDb(); resetQueryInstance(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); await rm(dir, { recursive: true, force: true }); });

const LONG = 34 * 1024;
const ada = () => askingPerson("ada", origin, (provider) => { factory.provider = provider; });

describe("an approved action with very long words", () => {
  it("about a map with a very long name is asked with its beginning and its id, runs, and has a record", async () => {
    const who = ada(), map = createMap(who.scope, "ö".repeat(LONG));
    const runId = await who.ask("Publish it", [callsTools(["publish_map", { id: map.id }]), says("It is public.")], onMap(map.id));
    const [{ id, confirmation }] = await who.waiting();
    expect(confirmation!.target).toBe(`Publish ${"ö".repeat(200)}… (${map.id})?`);
    await who.answer(id, true);
    expect(await who.record(runId)).toMatchObject({ state: "completed", text: "It is public.", actions: [{ status: "succeeded", decision: "approved" }] });
    expect(jsonBytes(await who.record(runId))).toBeLessThanOrEqual(RECOVERY_LIMITS.receiptBytes);
    expect(assistantWorkForTests("ada")).toEqual({ work: 0, cleanups: 0 });
  });
  it("such as an address the card has to show whole, keeps the beginning of it once it has ended", async () => {
    const who = ada(), map = createMap(who.scope, "Trams"), url = `https://tiles.example.test/${"a".repeat(LONG)}/style.json`;
    const runId = await who.ask("Use this style", [callsTools(["update_map", { id: map.id, customBasemap: { url } }]), says("Tried it.")], onMap(map.id));
    const [{ id, confirmation }] = await who.waiting();
    expect(confirmation!.target).toContain(url);
    await who.answer(id, true);
    const record = await who.record(runId);
    expect(record.state).not.toBe("running");
    expect(record.incomplete).toBe(true);
    expect(record.actions[0].label).toMatch(/^Use the basemap style at https:\/\/tiles\.example\.test\/a+…$/);
    expect(jsonBytes(record)).toBeLessThanOrEqual(RECOVERY_LIMITS.receiptBytes);
    expect(assistantWorkForTests("ada").work).toBe(0);
  });
});

describe("a record that is kept", () => {
  const receipt = (label: string): RunReceipt => ({ id: "r", state: "completed", text: "Done.", incomplete: false,
    actions: [{ id: "a", tool: "update_map", status: "succeeded", label, subject: { resource: "maps", id: "m", name: label } }],
    confirmations: [{ id: "g", runId: "r", tool: "delete_map", args: {}, decision: "approved", confirmation: { target: label, button: "Delete map", consequence: "It goes." } }] });
  it("loses the length of its words, and says so, only where they don't fit", () => {
    const fits = receipt("x".repeat(1_000));
    expect(compactReceipt(fits, RECOVERY_LIMITS.receiptBytes, true)).toEqual(fits);
    const cut = compactReceipt(receipt("x".repeat(LONG)), RECOVERY_LIMITS.receiptBytes, true), short = `${"x".repeat(200)}…`;
    expect(cut).toMatchObject({ incomplete: true, text: "Done.", actions: [{ label: short, subject: { id: "m", name: short } }], confirmations: [{ decision: "approved", confirmation: { target: short, button: "Delete map" } }] });
  });
  it("is counted with the words of its question before that is asked", () => {
    const store = new AssistantRunStore(), scope = testAccountScope(metadataDb(), "ada"), id = store.reserve(scope).id;
    store.bind(scope, id, {});
    // Room for one more action, and none for a question beside it.
    let n = 0; const call = () => ({ id: `${n++}-${"c".repeat(2_000)}`, name: "get_map", args: {} });
    const words = { target: "Delete it?", button: "Delete map", consequence: "It goes." };
    for (;;) {
      const next = call();
      try { store.admit(scope, id, next, words); } catch (error) { expect((error as ApiError).code).toBe("assistant_recovery_limit"); expect(() => store.admit(scope, id, next)).not.toThrow(); break; }
      store.record(scope, id, { type: "tool_call", id: next.id, tool: next.name, args: {} });
    }
  });
});

it("a request whose record can't be ended ends all the same for whoever waits for it", async () => {
  const scope = ada().scope, runId = assistantRuns.reserve(scope).id;
  assistantRuns.bind(scope, runId, {});
  vi.spyOn(assistantRuns, "finish").mockImplementation(() => { throw new ApiError("assistant_recovery_limit", "Too large.", 413); });
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  async function* events(): AsyncGenerator<AssistantEvent> { yield { type: "message", text: "Done." }; yield { type: "done", reason: "end" }; }
  const text = await runStream(scope, events(), runId).text();
  expect(text.trim().split("\n")).toHaveLength(2);
  expect(assistantWorkForTests("ada").work).toBe(0);
  expect(logged).toHaveBeenCalledTimes(1);
});
