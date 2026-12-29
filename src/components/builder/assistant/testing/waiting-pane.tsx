import { act } from "react";
import { createRoot } from "react-dom/client";
import { vi } from "vitest";
import type { AssistantContext } from "@/lib/assistant/context";
import type { RunSnapshot, WaitingAction } from "@/lib/assistant/runs";
import { HostEvent, installDomHost } from "@/components/testing/dom-host";
import { DocumentEditorContext, type DocumentEditorPort } from "../../../document-editor-context";
import { DocumentSequence } from "../../../document-sequence";
import { AssistantPanel } from "../../AssistantPanel";
import { conversation } from "../conversation-store";
import type { PageFacts } from "../talking-about";

/**
 * The assistant's pane on one page after another, over a made-up server that
 * keeps its requests as the real one does: what waits is listed until it is
 * answered or ended. The hook, the store and the pane are the product's own.
 */

const PAIR = { model: "claude-sonnet-5", effort: "high", defaulted: { model: true, effort: true } };
export const lines = (...events: object[]) => new Response(events.map((event) => `${JSON.stringify(event)}\n`).join(""), { headers: { "content-type": "application/x-ndjson" } });
/** A reply that comes in pieces, for as long as the test says. */
export function streaming() {
  let out!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start(controller) { out = controller; } });
  return {
    response: new Response(body, { headers: { "content-type": "application/x-ndjson" } }),
    say: (...events: object[]) => { for (const event of events) out.enqueue(new TextEncoder().encode(`${JSON.stringify(event)}\n`)); },
    end: () => out.close(),
    /** The connection goes, or the browser gave the request up. */
    cut: () => out.error(new TypeError("network error")),
  };
}
export const refusal = (code: string, message: string, status: number) => Response.json({ error: { code, message } }, { status });

export function asked(id: string, mapId: string | null, over: Partial<WaitingAction> = {}): WaitingAction {
  return { id, runId: `run-${id}`, tool: "publish_map", args: {}, mapId, message: `Please do ${id}`,
    confirmation: { target: `Publish ${id}?`, button: "Publish map", consequence: "Anyone with the link can see it." }, ...over };
}
export const waits = (action: WaitingAction, over: Partial<RunSnapshot> = {}): RunSnapshot =>
  ({ id: action.runId, state: "awaiting_confirmation", text: `About ${action.id}.`, actions: [], incomplete: false, pending: action, provenance: { requested: PAIR }, ...over });
export const ended = (action: WaitingAction, over: Partial<RunSnapshot> = {}): RunSnapshot =>
  ({ id: action.runId, state: "completed", text: `Done with ${action.id}.`, actions: [], incomplete: false, ...over });

type Answer = Response | undefined | Promise<Response | undefined>;
export interface Call { method: string; url: string; body?: Record<string, unknown> }

export class FakeServer {
  readonly records = new Map<string, RunSnapshot>();
  readonly calls: Call[] = [];
  /** What the test answers itself, before the server's own replies. */
  answer: (method: string, url: string, body?: Record<string, unknown>) => Answer = () => undefined;
  private reserved = 0;

  hold(...records: RunSnapshot[]) { for (const record of records) this.records.set(record.id, record); }
  forgetAll() { this.records.clear(); }
  waiting(): WaitingAction[] { return [...this.records.values()].flatMap((record) => record.pending ? [record.pending] : []); }
  sent(method: string, url: string) { return this.calls.filter((call) => call.method === method && call.url === url); }

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = String(input), method = init.method ?? "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : undefined;
    this.calls.push({ method, url, ...(body ? { body } : {}) });
    const mine = this.answer(method, url, body);
    const given = await (init.signal && mine instanceof Promise ? Promise.race([mine, aborted(init.signal)]) : mine);
    if (given) return given;
    if (url === "/api/assistant") return Response.json({ enabled: true, provider: "anthropic", model: "claude-sonnet-5", stepBudget: 8 });
    if (url === "/api/assistant/pending") return Response.json({ pending: this.waiting() });
    if (url === "/api/assistant/runs" && method === "POST") {
      const id = `sent-${++this.reserved}`;
      const record: RunSnapshot = { id, state: "reserved", text: "", actions: [], incomplete: false };
      this.hold(record);
      return Response.json(record, { status: 201 });
    }
    const id = /^\/api\/assistant\/runs\/([^/]+)/.exec(url)?.[1];
    const record = id ? this.records.get(id) : undefined;
    if (id && !record) return refusal("assistant_run_unavailable", "This assistant request is no longer available.", 404);
    if (record && method === "DELETE" && record.pending) {
      this.hold({ ...record, state: "interrupted", pending: undefined, confirmations: [{ ...record.pending, decision: "superseded" }] });
    }
    if (record) return Response.json(this.records.get(record.id));
    throw new Error(`The pane asked something this test does not answer: ${method} ${url}`);
  };
}
function aborted(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    const stop = () => reject(new DOMException("The page was left.", "AbortError"));
    if (signal.aborted) stop(); else signal.addEventListener("abort", stop);
  });
}

export interface Held<T> { promise: Promise<T>; give: (value: T) => void }
export function held<T>(): Held<T> { let give!: (value: T) => void; const promise = new Promise<T>((resolve) => { give = resolve; }); return { promise, give }; }

export function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; }, clear: () => map.clear(), getItem: (key) => map.get(key) ?? null,
    key: (i) => [...map.keys()][i] ?? null, removeItem: (key) => { map.delete(key); }, setItem: (key, value) => { map.set(key, String(value)); },
  };
}

/** A document's editor: what goes through it waits its turn, and the document
 * is read again after each turn. One that was halted takes nothing any more. */
export function documentEditor() {
  const sequence = new DocumentSequence("A"), readAgain = vi.fn();
  const editor: DocumentEditorPort = { sequence, request: fetch, turn: (work) => sequence.enqueue(async () => {
    if (sequence.stale) throw new Error(sequence.haltMessage);
    await work(); readAgain();
  }) };
  return { editor, sequence, readAgain };
}

export function waitingPane(editor: DocumentEditorPort | null = null) {
  const host = installDomHost(), server = new FakeServer(), mutated = vi.fn();
  vi.stubGlobal("fetch", server.fetch);
  const container = host.document.createElement("div");
  // The transcript follows its end, which the host does not lay out.
  Object.getPrototypeOf(container).scrollTo ??= () => {};
  Object.getPrototypeOf(container).getBoundingClientRect ??= () => ({ top: 0 });
  host.document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  const settle = async () => { for (let i = 0; i < 8; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
  const buttons = () => container.querySelectorAll("button");
  const button = (name: string) => buttons().find((element) => element.textContent?.trim() === name || element.getAttribute("aria-label") === name) ?? null;
  const box = () => container.querySelector("[data-assistant-input]")!;
  const press = async (name: string) => {
    const found = button(name);
    if (!found) throw new Error(`There is no "${name}" button. The pane says: ${container.textContent}`);
    await act(async () => { found.dispatchEvent(new HostEvent("click", { bubbles: true, cancelable: true })); });
  };
  const boxHandlers = () => {
    const element = box() as unknown as Record<string, { onChange: (event: unknown) => void; onKeyDown: (event: unknown) => void }>;
    return element[Object.keys(element).find((name) => name.startsWith("__reactProps$"))!];
  };
  const type = async (text: string) => { await act(async () => { boxHandlers().onChange({ target: { value: text } }); }); };
  /** As the Send button does it. */
  const submit = async () => { await act(async () => { box().closest("form")!.dispatchEvent(new HostEvent("submit", { bubbles: true, cancelable: true })); }); };
  /** A page as it is, with what it knows of itself. */
  const show = async (context: AssistantContext, facts?: PageFacts, wait = true) => {
    const page = context.page === "builder" ? context.mapId : context.page;
    await act(async () => root.render(<DocumentEditorContext.Provider value={editor}>
      <AssistantPanel key={page} context={context} facts={facts} onMutate={mutated} layerDataDownloads={{} as never} />
    </DocumentEditorContext.Provider>));
    if (wait) await settle();
  };
  return {
    server, host, container, mutated, settle, button, press, type, box, submit, show,
    enter: async () => { await act(async () => { boxHandlers().onKeyDown({ key: "Enter", shiftKey: false, preventDefault() {} }); }); },
    /** Go to a map, or to a page that is none. */
    async open(page: string | null, wait = true) {
      await show(page === null ? { page: "sql", draft: "", selection: null, lastExecution: null } : { page: "builder", mapId: page, selectedLayerId: null }, undefined, wait);
    },
    async send(text: string, wait = true) {
      await type(text);
      await submit();
      if (wait) await settle();
    },
    async focusWindow(wait = true) {
      await act(async () => { window.dispatchEvent(new HostEvent("focus") as unknown as Event); });
      if (wait) await settle();
    },
    text: () => container.textContent ?? "",
    card: () => container.querySelector("[data-confirmation]")?.textContent ?? "",
    announced: () => container.querySelector("[data-turn-status]")?.textContent ?? "",
    /** The finished turns and the live one, as the pane draws them. */
    turns: () => container.querySelectorAll("[data-turn]").map((turn) => turn.textContent ?? ""),
    close() { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); conversation.resetForTests(); },
  };
}
