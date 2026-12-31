import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ActionEffects } from "@/lib/assistant/action-metadata";
import { DocumentEditorContext, type DocumentEditorPort } from "../../document-editor-context";
import { DocumentSequence } from "../../document-sequence";
import { conversation } from "./conversation-store";
import { useAssistantTurn } from "./use-assistant-turn";

/**
 * The assistant works beside an open map. Where it is refused because
 * something has a newer version, the map stops only if that something is the
 * map: a workflow that was changed says nothing about it.
 */

beforeEach(() => conversation.resetForTests());
afterEach(() => vi.unstubAllGlobals());

const STALE = { error: { code: "stale_revision", message: "This item has changed. Reload it before trying again." } };
type Writes = ActionEffects["writes"];

/** A turn in which one action is refused, with what it would have written. */
async function refusedAt(writes: Writes): Promise<boolean> {
  const sequence = new DocumentSequence("map"), ended = { id: "run", state: "completed", text: "", actions: [], incomplete: false };
  const event = { type: "tool_result", id: "call", tool: "any_tool", ok: false, body: STALE, effects: { readOnly: false, writes }, outcome: "refused", elapsedMs: 1 };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/assistant/messages") return new Response(`${JSON.stringify(event)}\n`, { headers: { "content-type": "application/x-ndjson" } });
    if (url === "/api/assistant/pending") return Response.json({ pending: [] });
    return Response.json(ended);
  });
  const editor = { sequence, request: fetch, turn: (work: () => Promise<void>) => sequence.enqueue(work), heldLayer: (id: string) => (id === "own" ? { id } : undefined) } as unknown as DocumentEditorPort;
  let turn!: ReturnType<typeof useAssistantTurn>;
  function Probe() { turn = useAssistantTurn(undefined, () => {}); return null; }
  renderToStaticMarkup(<DocumentEditorContext.Provider value={editor}><Probe /></DocumentEditorContext.Provider>);
  await turn.submitText("Run the workflow");
  return sequence.stale;
}
const one = (resource: Writes[number]["resource"], ...ids: string[]): Writes => [{ resource, ids, collection: !ids.length }];

it.each([
  ["a workflow it was to run", one("recipes", "workflow")],
  ["a run of one", one("runs")],
  ["another map", one("maps", "other")],
  ["a layer of another map", one("layers", "elsewhere")],
])("the map goes on after a refusal about %s", async (_, writes) => {
  expect(await refusedAt(writes)).toBe(false);
});

it.each([
  ["itself", one("maps", "map")],
  ["one of its layers", one("layers", "own")],
])("the map stops after a refusal about %s", async (_, writes) => {
  expect(await refusedAt(writes)).toBe(true);
});
