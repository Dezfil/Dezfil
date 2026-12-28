import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closePrivateState, openPrivateState } from "../../auth/private-state";
import { conversation, ConversationStore } from "./conversation-store";
import { asked, ended, held, lines, memoryStorage, waitingPane, waits } from "./testing/waiting-pane";

/**
 * A waiting turn belongs to the map its message was sent from: every other
 * page is free, whenever the person went there, and nothing but its end, or
 * another account, makes the tab forget it.
 */

let pane: ReturnType<typeof waitingPane>;
beforeEach(() => { vi.stubGlobal("sessionStorage", memoryStorage()); conversation.resetForTests(); pane = waitingPane(); });
afterEach(() => { pane.close(); });

const ACTION = asked("trams", "A", { runId: "sent-1" });
const question = { type: "confirm_required", id: ACTION.id, tool: ACTION.tool, args: ACTION.args, confirmation: ACTION.confirmation };
/** The server asks as soon as the message is sent. */
const asking = () => { pane.server.answer = (method, url) => {
  if (url !== "/api/assistant/messages" || method !== "POST") return undefined;
  pane.server.hold(waits(ACTION));
  return lines({ type: "message", text: "Shall I?" }, question);
}; };
const nothingOfIt = () => {
  expect(pane.card()).toBe("");
  expect(pane.turns().join()).not.toContain("trams");
  expect(pane.text()).not.toContain("Please publish");
  expect(pane.button("Stop")).toBeNull();
  expect(pane.box().disabled).toBe(false);
  expect(pane.box().getAttribute("placeholder")).toBe("Ask the assistant…");
};

describe("elsewhere", () => {
  it("shows nothing of a turn that waits on another map, and keeps the finished ones and the draft's place", async () => {
    conversation.set({ turns: [{ role: "user", text: "Earlier", runId: "r0" }, { role: "assistant", text: "Answered.", runId: "r0" }] });
    asking();
    await pane.open("A");
    await pane.send("Please publish it");
    expect(pane.card()).toContain("Publish trams?");
    for (const page of ["B", null]) {
      await pane.open(page);
      nothingOfIt();
      expect(pane.text()).toContain("Answered.");
      expect(conversation.get().live.choice, "the model picker reads the next message's own choice").toBeUndefined();
    }
  });
  it("lets go of a turn whose card arrives after the person has left", async () => {
    const outcome = held<Response | undefined>();
    pane.server.answer = (method, url) => {
      if (url === "/api/assistant/messages") { pane.server.hold(waits(ACTION)); return lines(question); }
      return url === "/api/assistant/runs/sent-1" && method === "GET" ? outcome.promise : undefined;
    };
    await pane.open("A");
    await pane.send("Please publish it");
    await pane.open("B");
    expect(pane.card()).toBe("");
    expect(pane.text()).not.toContain("Please publish");
    outcome.give(undefined);
    await pane.settle();
    nothingOfIt();
    expect(conversation.remembered).toMatchObject([{ runId: "sent-1", actionId: "trams", mapId: "A", message: ACTION.message }]);
  });
  it("sends a request home that turns out to be waiting when its outcome is checked", async () => {
    let known = false;
    pane.server.answer = (method, url) => {
      if (url === "/api/assistant/messages") { pane.server.hold({ ...waits(ACTION), state: "running", pending: undefined }); return lines({ type: "message", text: "Let me see." }); }
      if (known) pane.server.hold(waits(ACTION));
      return undefined;
    };
    await pane.open("A");
    await pane.send("Please publish it");
    await pane.open("B");
    expect(pane.button("Check request outcome")).not.toBeNull();
    known = true;
    await pane.press("Check request outcome");
    await pane.settle();
    nothingOfIt();
    expect(pane.button("Check request outcome")).toBeNull();
  });
});

describe("a Stop pressed as the card arrives", () => {
  it("ends the request on whatever page the person is by then", async () => {
    const outcome = held<Response | undefined>();
    let reads = 0;
    pane.server.answer = (method, url) => {
      if (url === "/api/assistant/messages") { pane.server.hold(waits(ACTION)); return lines(question); }
      return url === "/api/assistant/runs/sent-1" && method === "GET" && ++reads === 1 ? outcome.promise : undefined;
    };
    await pane.open("A");
    await pane.send("Please publish it");
    await pane.press("Stop");
    await pane.open("B");
    outcome.give(undefined);
    await pane.settle();
    expect(pane.server.sent("DELETE", "/api/assistant/runs/sent-1")).toHaveLength(1);
    expect(pane.server.waiting()).toEqual([]);
    expect(conversation.remembered).toEqual([]);
    // It has ended, so it is a finished turn like the others.
    expect(pane.turns().at(-1)).toContain("You stopped the request, so this was not done.");
  });
  it("ends the request also when the card had not reached the tab yet", async () => {
    const reply = held<Response | undefined>();
    pane.server.answer = (_method, url) => {
      if (url !== "/api/assistant/messages") return undefined;
      pane.server.hold(waits(ACTION));
      return reply.promise;
    };
    await pane.open("A");
    await pane.send("Please publish it");
    expect(pane.card()).toBe("");
    await pane.press("Stop");
    await pane.settle();
    expect(pane.server.sent("DELETE", "/api/assistant/runs/sent-1")).toHaveLength(1);
    expect(pane.card()).toBe("");
    expect(pane.box().disabled).toBe(false);
  });
});

describe("what the tab remembers", () => {
  const turn = { runId: "run", actionId: "action", mapId: "A", message: "Publish it" };
  it("survives a reload and the broom", () => {
    const before = new ConversationStore();
    before.remember(turn);
    before.clear();
    expect(before.remembered).toEqual([turn]);
    expect(new ConversationStore().remembered).toEqual([turn]);
    before.forget("run");
    expect(new ConversationStore().remembered).toEqual([]);
  });
  it("holds one entry for a request, whichever question it asked last", () => {
    const store = new ConversationStore();
    store.remember(turn);
    store.remember({ ...turn, actionId: "second" });
    expect(store.remembered).toEqual([{ ...turn, actionId: "second" }]);
  });
  it("is a handful, whatever became of the maps it speaks of", () => {
    const store = new ConversationStore();
    for (let i = 0; i < 20; i += 1) store.remember({ ...turn, runId: `run-${i}` });
    expect(new ConversationStore().remembered.map(({ runId }) => runId)).toEqual(Array.from({ length: 8 }, (_, i) => `run-${i + 12}`));
  });
  it("is empty for the next account in the same tab, with nothing left in the browser", async () => {
    openPrivateState("first");
    asking();
    await pane.open("A");
    await pane.send("Please publish it");
    expect(sessionStorage.getItem("dezfil.assistant.waiting")).toContain(ACTION.message);
    closePrivateState();
    openPrivateState("second");
    expect(conversation.remembered).toEqual([]);
    expect(conversation.get().waiting).toEqual([]);
    expect(conversation.get().live.pending).toBeNull();
    expect(sessionStorage.getItem("dezfil.assistant.waiting")).toBeNull();
    expect(new ConversationStore().remembered).toEqual([]);
  });
  it("stays in the page's memory where the browser refuses to store it", () => {
    vi.stubGlobal("sessionStorage", { ...memoryStorage(), setItem: () => { throw new Error("The store is full."); } });
    const store = new ConversationStore();
    store.remember(turn);
    expect(store.remembered).toEqual([turn]);
  });
  it("ends with the request", async () => {
    asking();
    await pane.open("A");
    await pane.send("Please publish it");
    expect(conversation.remembered).toHaveLength(1);
    const asks = pane.server.answer;
    pane.server.answer = (method, url, body) => {
      if (!body?.resolution) return asks(method, url, body);
      pane.server.hold(ended(ACTION));
      return lines({ type: "message", text: "Done with trams." });
    };
    await pane.press("Publish map");
    await pane.settle();
    expect(pane.turns().at(-1)).toContain("Done with trams.");
    expect(conversation.remembered).toEqual([]);
  });
});
