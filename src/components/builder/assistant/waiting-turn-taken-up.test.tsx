import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import shipped from "@/lib/assistant/model-catalogue.json";
import { describeModel } from "@/lib/assistant/model-knowledge";
import { HostEvent, type HostElement } from "@/components/testing/dom-host";
import { conversation } from "./conversation-store";
import { asked, documentEditor, ended, held, lines, memoryStorage, refusal, waitingPane, waits } from "./testing/waiting-pane";

/**
 * A map's pane finds by itself what waits there: as it opens, after each
 * turn, and when the person comes back to the window. It only ever reads, it
 * never takes the box from somebody who writes, and a press answers the card
 * it was made on or nothing.
 */

let pane: ReturnType<typeof waitingPane>;
beforeEach(() => { vi.stubGlobal("sessionStorage", memoryStorage()); conversation.resetForTests(); pane = waitingPane(); });
afterEach(() => { pane.close(); });

const TRAMS = asked("trams", "A"), PARKS = asked("parks", "A"), BUSES = asked("buses", "B");
const writes = () => pane.server.calls.filter((call) => call.method !== "GET");
const RECORD = (action = TRAMS) => `/api/assistant/runs/${action.runId}`;
const LIST = "/api/assistant/pending";
/** What the browser would call for a press, kept beyond the button's life. */
const pressOf = (name: string) => {
  const button = pane.button(name) as unknown as HostElement & Record<string, { onClick: () => void }>;
  const { onClick } = button[Object.keys(button).find((key) => key.startsWith("__reactProps$"))!];
  return () => act(async () => { onClick(); });
};

describe("a map that is opened", () => {
  it("shows what waits there, with its message, in a tab that never saw it, and does nothing else", async () => {
    pane.server.hold(waits(BUSES), waits(TRAMS));
    await pane.open("A");
    expect(pane.turns()).toHaveLength(1);
    expect(pane.turns()[0]).toContain("Please do trams");
    expect(pane.card()).toContain("Publish trams?");
    expect(pane.box().disabled).toBe(true);
    expect(pane.text()).not.toContain("buses");
    expect(writes()).toEqual([]);
    // The page has just read the map itself.
    expect(pane.mutated).not.toHaveBeenCalled();
  });
  it("does not announce an action that was already waiting", async () => {
    pane.server.hold(waits(TRAMS));
    await pane.open("A");
    expect(pane.card()).toContain("Publish trams?");
    expect(pane.announced()).toBe("");
  });
  it("shows it again after the person was elsewhere, below the turns that ended meanwhile", async () => {
    pane.server.hold(waits(TRAMS));
    await pane.open("A");
    await pane.open("B");
    expect(pane.card()).toBe("");
    pane.server.answer = (_method, url) => {
      if (url !== "/api/assistant/messages") return undefined;
      pane.server.hold({ id: "sent-1", state: "completed", text: "Two layers.", actions: [], incomplete: false });
      return lines({ type: "message", text: "Two layers." });
    };
    await pane.send("What is on this map?");
    await pane.open("A");
    expect(pane.turns()).toHaveLength(2);
    expect(pane.turns()[0]).toContain("Two layers.");
    expect(pane.turns()[1]).toContain("Publish trams?");
  });
  it("leaves the model picker free on another page", async () => {
    pane.server.hold(waits(TRAMS));
    pane.server.answer = (_method, url) => url !== "/api/assistant" ? undefined : Response.json({
      enabled: true, provider: "anthropic", model: "claude-sonnet-5", stepBudget: 8,
      models: ["claude-sonnet-5", "claude-opus-5"].map((id) => describeModel("anthropic", id, shipped)),
    });
    const picker = () => pane.container.querySelector("[data-model-picker]")!;
    await pane.open("A");
    expect(picker().disabled).toBe(true);
    await pane.open("B");
    expect(picker().disabled).toBe(false);
  });
  it("shows the oldest first, and the next once that turn has ended", async () => {
    pane.server.hold(waits(TRAMS), waits(PARKS));
    pane.server.answer = (_method, _url, body) => {
      if (!body?.resolution) return undefined;
      pane.server.hold(ended(TRAMS));
      return lines({ type: "message", text: "Done with trams." });
    };
    await pane.open("A");
    expect(pane.card()).toContain("Publish trams?");
    await pane.press("Publish map");
    await pane.settle();
    expect(pane.turns()[0]).toContain("Done with trams.");
    expect(pane.card()).toContain("Publish parks?");
    expect(pane.server.sent("POST", "/api/assistant/messages")).toHaveLength(1);
  });
  it("shows nothing when the person has left before the answer came", async () => {
    pane.server.hold(waits(TRAMS));
    const record = held<Response | undefined>();
    pane.server.answer = (_method, url) => url === RECORD() ? record.promise : undefined;
    await pane.open("A");
    await pane.open("B");
    record.give(undefined);
    await pane.settle();
    expect(pane.card()).toBe("");
    expect(pane.box().disabled).toBe(false);
  });
});

describe("a card whose question is settled somewhere else", () => {
  beforeEach(async () => { pane.server.hold(waits(TRAMS)); await pane.open("A"); });

  it("gives way to the finished turn when the window gets the focus", async () => {
    pane.server.hold(ended(TRAMS, { actions: [{ id: "c1", tool: "publish_map", status: "succeeded", effects: { readOnly: false, writes: ["map"] } } as never] }));
    await pane.focusWindow();
    expect(pane.card()).toBe("");
    expect(pane.turns()).toHaveLength(1);
    expect(pane.turns()[0]).toContain("Please do trams");
    expect(pane.turns()[0]).toContain("Done with trams.");
    expect(pane.box().disabled).toBe(false);
    expect(conversation.remembered).toEqual([]);
    expect(pane.mutated, "the map changed under this page").toHaveBeenCalledTimes(1);
    expect(writes()).toEqual([]);
  });
  it("gives way to the next question of the same request", async () => {
    pane.server.hold(waits(asked("poster", "A", { runId: TRAMS.runId, message: TRAMS.message })));
    await pane.focusWindow();
    expect(pane.card()).toContain("Publish poster?");
    expect(pane.turns()).toHaveLength(1);
  });
  it("offers its outcome while the request still runs, here alone, and reads it again by itself", async () => {
    pane.server.hold(waits(TRAMS, { state: "running", pending: undefined }));
    await pane.focusWindow();
    expect(pane.card()).toBe("");
    expect(pane.button("Check request outcome")).not.toBeNull();
    await pane.open("B");
    expect(pane.button("Check request outcome")).toBeNull();
    expect(pane.turns()).toEqual([]);
    expect(pane.box().disabled).toBe(false);
    await pane.open("A");
    expect(pane.button("Check request outcome")).not.toBeNull();
    pane.server.hold(ended(TRAMS));
    await pane.focusWindow();
    expect(pane.turns()[0]).toContain("Done with trams.");
    expect(pane.button("Check request outcome")).toBeNull();
    expect(pane.box().disabled).toBe(false);
  });
  it("does not call an approved action not done while the request still runs", async () => {
    const approved = { ...TRAMS, callId: "c1", decision: "approved" as const };
    pane.server.hold(waits(TRAMS, { state: "running", pending: undefined, confirmations: [approved] }));
    await pane.focusWindow();
    expect(pane.text()).not.toContain("this was not done");
    // The finished record is the one that can say so.
    pane.server.hold(ended(TRAMS, { state: "interrupted", confirmations: [approved] }));
    await pane.focusWindow();
    expect(pane.turns()[0]).toContain("Confirmed by you, but the request stopped before it ran, so this was not done.");
  });
  it("is not exchanged for an older one while it stands", async () => {
    const first = pane.server.answer;
    pane.server.answer = (method, url, body) => url === LIST ? Response.json({ pending: [PARKS, TRAMS] }) : first(method, url, body);
    pane.server.hold(waits(PARKS));
    await pane.focusWindow();
    expect(pane.card()).toContain("Publish trams?");
  });
});

describe("a look that comes only half way", () => {
  it("changes nothing: the card and the dot stand together until the record is read too", async () => {
    pane.server.hold(waits(TRAMS));
    await pane.open("A");
    pane.server.hold(ended(TRAMS));
    pane.server.answer = (_method, url) => url === RECORD() ? refusal("internal", "Out of order", 500) : undefined;
    await pane.focusWindow();
    expect(pane.card()).toContain("Publish trams?");
    expect(conversation.get().waiting).toHaveLength(1);
    pane.server.answer = () => undefined;
    await pane.focusWindow();
    expect(pane.card()).toBe("");
    expect(conversation.get().waiting).toEqual([]);
  });
});

describe("a press", () => {
  const answers = () => pane.server.sent("POST", "/api/assistant/messages").map((call) => call.body);

  it("answers the card it was made on, and nothing once that has given way", async () => {
    pane.server.hold(waits(TRAMS));
    await pane.open("A");
    const late = pressOf("Publish map");
    pane.server.hold(waits(asked("poster", "A", { runId: TRAMS.runId })));
    await pane.focusWindow();
    expect(pane.card()).toContain("Publish poster?");
    await late();
    await pane.settle();
    expect(answers()).toEqual([]);
    expect(pane.card()).toContain("Publish poster?");
  });
  it("is taken once, however often it is made", async () => {
    pane.server.hold(waits(TRAMS));
    const reply = held<Response | undefined>();
    pane.server.answer = (_method, _url, body) => body?.resolution ? reply.promise : undefined;
    await pane.open("A");
    const again = pressOf("Publish map");
    await pane.press("Publish map");
    await again();
    pane.server.hold(ended(TRAMS));
    reply.give(lines({ type: "message", text: "Done with trams." }));
    await pane.settle();
    expect(answers()).toEqual([{ resolution: { pending: "trams", approved: true } }]);
  });
  it("takes its action off the list at once, before anything is read", async () => {
    pane.server.hold(waits(TRAMS));
    const reply = held<Response | undefined>();
    pane.server.answer = (_method, _url, body) => body?.resolution ? reply.promise : undefined;
    await pane.open("A");
    expect(conversation.get().waiting).toHaveLength(1);
    await pane.press("Publish map");
    expect(conversation.get().waiting).toEqual([]);
    pane.server.hold(ended(TRAMS));
    reply.give(lines({ type: "message", text: "Done with trams." }));
    await pane.settle();
  });
});

describe("reads that cross", () => {
  it("keep the newer list when the older one comes back last", async () => {
    await pane.open("A");
    const older = held<Response | undefined>();
    let reads = 0;
    pane.server.answer = (_method, url) => url === LIST && ++reads === 1 ? older.promise : undefined;
    await pane.focusWindow();
    pane.server.hold(waits(TRAMS));
    await pane.focusWindow();
    expect(pane.card()).toContain("Publish trams?");
    older.give(Response.json({ pending: [] }));
    await pane.settle();
    expect(conversation.get().waiting).toHaveLength(1);
    expect(pane.card()).toContain("Publish trams?");
  });
  it("change nothing while a request is under way, and are made again after it", async () => {
    await pane.open("A");
    const list = held<Response | undefined>(), reply = held<Response | undefined>();
    let reads = 0;
    pane.server.answer = (_method, url) => url === LIST && ++reads === 1 ? list.promise
      : url === "/api/assistant/messages" ? reply.promise : undefined;
    await pane.focusWindow();
    pane.server.hold(waits(TRAMS));
    await pane.send("What is on this map?");
    list.give(Response.json({ pending: [TRAMS] }));
    await pane.focusWindow();
    expect(pane.card()).toBe("");
    expect(pane.turns().at(-1)).toContain("What is on this map?");
    pane.server.hold({ id: "sent-1", state: "completed", text: "Two layers.", actions: [], incomplete: false });
    reply.give(lines({ type: "message", text: "Two layers." }));
    await pane.settle();
    expect(pane.turns()[0]).toContain("Two layers.");
    expect(pane.card()).toContain("Publish trams?");
  });
});

describe("somebody who is writing", () => {
  /** The browser tells of a lost focus; the host leaves that to the test. */
  const leave = () => { const box = pane.box(); box.blur(); box.dispatchEvent(new HostEvent("focusout", { bubbles: true })); };
  beforeEach(async () => { await pane.open("A"); await pane.type("Colour the par"); pane.box().focus(); });

  it("keeps the box, and is shown the card once they have stopped", async () => {
    pane.server.hold(waits(TRAMS));
    await pane.focusWindow();
    expect(pane.card()).toBe("");
    expect(pane.box().disabled).toBe(false);
    expect(conversation.get().input).toBe("Colour the par");
    expect(conversation.get().waiting, "the list itself is no secret").toHaveLength(1);
    // On Send or on the choice of a model they are still about to send it.
    pane.button("Send")!.focus();
    await pane.focusWindow();
    expect(pane.card()).toBe("");
    pane.button("Send")!.blur();
    await pane.focusWindow();
    expect(pane.card()).toContain("Publish trams?");
    expect(conversation.get().input).toBe("Colour the par");
  });
  it("is shown the card without coming back to the window: after they left the box, or emptied it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    try {
      for (const [stop, kept] of [[leave, "Colour the par"], [() => pane.type(""), ""]] as const) {
        pane.server.hold(waits(TRAMS));
        await pane.focusWindow();
        expect(pane.card()).toBe("");
        await act(async () => { await stop(); });
        // Whoever left the box to press Send still finds Send under their hand.
        await act(async () => { await vi.advanceTimersByTimeAsync(300); });
        expect(pane.card()).toBe("");
        await act(async () => { await vi.advanceTimersByTimeAsync(600); });
        await pane.settle();
        expect(pane.card()).toContain("Publish trams?");
        await pane.press("Stop");
        await pane.settle();
        expect(pane.card()).toBe("");
        expect(pane.box().value).toBe(kept);
        await pane.type("Colour the par"); pane.box().focus();
      }
    } finally { vi.useRealTimers(); }
  });
  it("keeps the box as they come back to the window, although the page is hidden for a moment then and has no focus", async () => {
    // It is not drawn until the server has said whose session this is, and
    // gets its focus back with that.
    const html = document.documentElement as unknown as { hidden?: boolean }, told = new Set<() => void>();
    vi.stubGlobal("MutationObserver", class { constructor(private tell: () => void) {} observe() { told.add(this.tell); } disconnect() { told.delete(this.tell); } });
    pane.server.hold(waits(TRAMS));
    html.hidden = true; pane.box().blur();
    await pane.focusWindow();
    expect(pane.server.sent("GET", RECORD())).toEqual([]);
    html.hidden = false; pane.box().focus();
    for (const tell of told) tell();
    await pane.settle();
    expect(pane.card()).toBe("");
    expect(pane.box().value).toBe("Colour the par");
    expect(conversation.get().waiting).toHaveLength(1);
  });
  it("keeps the box when the writing began while the card was read", async () => {
    pane.box().blur();
    pane.server.hold(waits(TRAMS));
    const record = held<Response | undefined>();
    pane.server.answer = (_method, url) => url === RECORD() ? record.promise : undefined;
    await pane.focusWindow();
    pane.box().focus();
    record.give(undefined);
    await pane.settle();
    expect(pane.card()).toBe("");
    expect(pane.box().disabled).toBe(false);
  });
});

describe("beside an editor with a queue of its own", () => {
  const publish = { id: "c1", tool: "publish_map", status: "succeeded", effects: { readOnly: false, writes: ["map"] } } as never;
  let document: ReturnType<typeof documentEditor>;
  beforeEach(() => { pane.close(); document = documentEditor(); pane = waitingPane(document.editor); });

  it("looks without reading the document again, until something that changes it has finished", async () => {
    pane.server.hold(waits(TRAMS));
    await pane.open("A");
    await pane.focusWindow();
    await pane.focusWindow();
    expect(pane.card()).toContain("Publish trams?");
    pane.server.hold(waits(TRAMS, { state: "running", pending: undefined }));
    await pane.focusWindow();
    expect(document.readAgain).not.toHaveBeenCalled();
    pane.server.hold(ended(TRAMS, { actions: [publish] }));
    await pane.focusWindow();
    expect(document.readAgain).toHaveBeenCalledTimes(1);
    await pane.focusWindow();
    expect(document.readAgain).toHaveBeenCalledTimes(1);
  });
  it("never sends an approval that was stopped while it waited behind a save", async () => {
    pane.server.hold(waits(TRAMS));
    await pane.open("A");
    const save = held<void>();
    const saving = document.sequence.enqueue(() => save.promise);
    await pane.press("Publish map");
    await pane.press("Stop");
    expect(pane.server.sent("POST", "/api/assistant/messages")).toEqual([]);
    save.give();
    await saving;
    await pane.settle();
    expect(pane.server.sent("POST", "/api/assistant/messages")).toEqual([]);
    expect(pane.server.sent("DELETE", RECORD())).toHaveLength(1);
    expect(pane.turns()[0]).toContain("You stopped the request, so this was not done.");
    expect(pane.box().disabled).toBe(false);
  });
  it("ends a request that was stopped so also when its record can't be read then, or the editor takes no work any more", async () => {
    for (const how of ["the record can't be read", "the editor refuses"]) {
      pane.server.hold(waits(TRAMS));
      pane.server.answer = () => undefined;
      await pane.open("A");
      await pane.focusWindow();
      const save = held<void>();
      const saving = document.sequence.enqueue(() => save.promise).catch(() => {});
      await pane.press("Publish map");
      expect(conversation.get().waiting, "it waits until something is sent").toHaveLength(1);
      await pane.press("Stop");
      if (how === "the editor refuses") document.sequence.halt();
      else pane.server.answer = (method, url) => method === "GET" && url !== "/api/assistant" ? refusal("internal", "Out of order", 500) : undefined;
      save.give();
      await saving;
      await pane.settle();
      expect(pane.server.sent("POST", "/api/assistant/messages"), how).toEqual([]);
      expect(pane.server.sent("DELETE", RECORD()), how).toHaveLength(1);
      expect(pane.server.waiting(), how).toEqual([]);
      expect(pane.turns().at(-1), how).toContain("You stopped the request, so this was not done.");
      expect(pane.box().disabled, how).toBe(false);
      pane.close(); conversation.resetForTests();
      vi.stubGlobal("sessionStorage", memoryStorage());
      document = documentEditor(); pane = waitingPane(document.editor);
    }
  });
  it("gives a message back that was stopped while it waited behind a save", async () => {
    await pane.open("A");
    const save = held<void>();
    const saving = document.sequence.enqueue(() => save.promise);
    await pane.send("Colour the parks");
    await pane.press("Stop");
    save.give();
    await saving;
    await pane.settle();
    expect(pane.server.sent("POST", "/api/assistant/messages")).toEqual([]);
    expect(conversation.get().input).toBe("Colour the parks");
  });
  it("gives a message back that the editor never took, also when another tab's card comes up", async () => {
    await pane.open("A");
    const save = held<void>();
    const saving = document.sequence.enqueue(() => save.promise);
    await pane.send("Colour the parks");
    pane.server.hold(waits(TRAMS));
    document.sequence.halt();
    save.give();
    await saving;
    await pane.settle();
    expect(pane.server.sent("POST", "/api/assistant/messages")).toEqual([]);
    expect(pane.server.sent("DELETE", "/api/assistant/runs/sent-1"), "its place is free again").toHaveLength(1);
    expect(pane.card()).toContain("Publish trams?");
    expect(pane.turns()).toHaveLength(1);
    await pane.press("Stop");
    await pane.settle();
    expect(pane.box().value).toBe("Colour the parks");
  });
});
