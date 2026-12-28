import { authenticateSession, createApiToken, issueSession } from "@/lib/auth/credentials";
import { getAccount } from "@/lib/metadata/accounts";
import { metadataDb } from "@/lib/metadata/db";
import { testAccountScope } from "@/lib/test-support/accounts";
import type { AssistantContext } from "../context";
import type { ModelProvider } from "../provider";
import { stubProvider, type ScriptEntry } from "../providers/stub";
import type { RunSnapshot, WaitingAction } from "../runs";
import { dispatchAssistantTestRoute } from "./route-dispatch";

/**
 * One account that asks the assistant through the shipped routes, with a
 * scripted model. The case hands over how a script reaches the provider
 * factory it mocks, so this helper mocks nothing itself.
 */
export function askingPerson(id: string, origin: string, answerWith: (provider: ModelProvider) => void) {
  const db = metadataDb(), scope = testAccountScope(db, id);
  const context = authenticateSession(issueSession(getAccount(id, db)!, db, Date.now()).secret, db)!;
  const token = createApiToken(context, "Route fixture", db).secret;
  const request = async (url: string, body?: unknown, signal?: AbortSignal, method = body === undefined ? "GET" : "POST") => dispatchAssistantTestRoute(new Request(origin + url, {
    method, signal, headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
  const call = (url: string, body?: unknown, method?: string) => request(url, body, undefined, method);
  const waiting = async () => (await (await call("/api/assistant/pending")).json() as { pending: WaitingAction[] }).pending;
  return {
    scope, call, request, waiting,
    async ask(message: string, script: ScriptEntry[], context?: AssistantContext) {
      answerWith(stubProvider(script));
      const { id: runId } = await (await call("/api/assistant/runs", {})).json() as { id: string };
      const response = await call("/api/assistant/messages", { runId, message, history: [], ...(context ? { context } : {}) });
      if (response.status !== 200) throw new Error(`The message was refused: ${response.status} ${await response.text()}`);
      await response.text();
      return runId;
    },
    async answer(pending: string, approved: boolean) {
      const response = await call("/api/assistant/messages", { resolution: { pending, approved } });
      if (response.status !== 200) throw new Error(`The answer was refused: ${response.status} ${await response.text()}`);
      await response.text();
    },
    record: async (runId: string) => await (await call(`/api/assistant/runs/${runId}`)).json() as RunSnapshot,
  };
}
let calls = 0;
/** A scripted reply that calls tools, each call with an id of its own. */
export const callsTools = (...calling: [name: string, args: Record<string, unknown>][]): ScriptEntry =>
  ({ text: "", toolCalls: calling.map(([name, args]) => ({ id: `call-${++calls}`, name, args })) });
export const says = (text: string): ScriptEntry => ({ text, toolCalls: [] });
export const onMap = (mapId: string, selectedLayerId: string | null = null): AssistantContext => ({ page: "builder", mapId, selectedLayerId });
