import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { conversation } from "./conversation-store";
import { asked, ended, held, lines, memoryStorage, refusal, waitingPane, waits } from "./testing/waiting-pane";

/**
 * What the pane says when a waiting turn can't be followed to its end: the
 * server forgot it, somebody else was first, or it could not be read at all.
 * Each sentence has to be true, above all the one that says nothing was done.
 */

let pane: ReturnType<typeof waitingPane>;
beforeEach(() => { vi.stubGlobal("sessionStorage", memoryStorage()); conversation.resetForTests(); pane = waitingPane(); });
afterEach(() => { pane.close(); });

const TRAMS = asked("trams", "A"), PARKS = asked("parks", "A");
const RECORD = `/api/assistant/runs/${TRAMS.runId}`, ANSWER = "/api/assistant/messages", LIST = "/api/assistant/pending";
const NOT_DONE = "The server no longer holds this request. If you did not confirm it in another tab, it was not done.";
const UNCERTAIN = "The outcome is uncertain. Check the affected data.";
const UNREAD = "Waiting actions couldn't be read. Reload this page to check them.";
const unknown = () => refusal("pending_unknown", "No such pending action.", 404);

describe("a request the server no longer knows", () => {
  beforeEach(async () => { pane.server.hold(waits(TRAMS)); await pane.open("A"); });
  const over = () => {
    expect(pane.card()).toBe("");
    expect(pane.box().disabled).toBe(false);
    expect(pane.button("Check request outcome")).toBeNull();
    expect(conversation.get().waiting).toEqual([]);
    expect(conversation.remembered).toEqual([]);
  };

  it("becomes a finished turn that says so, with the words the tab still has", async () => {
    pane.server.forgetAll();
    await pane.focusWindow();
    over();
    expect(pane.turns()).toEqual([expect.stringMatching(/^Please do trams.*About trams\..*The server no longer holds this request/)]);
    expect(pane.turns()[0]).toContain(NOT_DONE);
    expect(pane.announced()).toContain(NOT_DONE);
    // It follows like any finished turn, and the model is told as well.
    await pane.open("B");
    expect(pane.text()).toContain(NOT_DONE);
    pane.server.answer = (_method, url) => url === ANSWER ? lines({ type: "message", text: "Yes." }) : undefined;
    await pane.send("Was it published?");
    expect(pane.server.sent("POST", ANSWER)[0].body?.history).toEqual([{ role: "user", text: "Please do trams" }, { role: "assistant", text: `About trams.\n\n${NOT_DONE}` }]);
  });
  it("says so also in a tab that was away, with only the message left", async () => {
    await pane.open("B");
    pane.server.forgetAll();
    await pane.open("A");
    over();
    expect(pane.turns()).toEqual([`Please do trams${NOT_DONE}`]);
  });
  it("says so for a press that comes too late, and nothing else", async () => {
    pane.server.forgetAll();
    pane.server.answer = (_method, _url, body) => body?.resolution ? unknown() : undefined;
    await pane.press("Publish map");
    await pane.settle();
    over();
    expect(pane.turns()[0]).toContain(NOT_DONE);
    expect(pane.text()).not.toContain("no longer available");
  });
  it("calls it uncertain when an approval was sent and never answered, after a reload too", async () => {
    const answer = held<Response | undefined>();
    let away = false;
    pane.server.answer = (_method, _url, body) => body?.resolution ? answer.promise : away ? refusal("internal", "Out of order", 500) : undefined;
    await pane.press("Publish map");
    expect(sessionStorage.getItem("dezfil.assistant.waiting"), "written down before anything is sent").toContain('"approved":true');
    away = true;
    answer.give(refusal("internal", "Out of order", 500));
    await pane.settle();
    away = false;
    pane.server.forgetAll();
    const kept = new Map([...Array(sessionStorage.length).keys()].map((i) => [sessionStorage.key(i)!, sessionStorage.getItem(sessionStorage.key(i)!)!]));
    await pane.focusWindow();
    over();
    expect(pane.turns()[0]).toContain(UNCERTAIN);
    expect(pane.text()).not.toContain("it was not done");
    expect(JSON.parse(kept.get("dezfil.assistant.waiting")!)).toEqual([expect.objectContaining({ runId: TRAMS.runId, approved: true })]);
  });
  it("does not call a cancelled one uncertain", async () => {
    pane.server.answer = (_method, _url, body) => { if (!body?.resolution) return undefined; pane.server.forgetAll(); return refusal("internal", "Out of order", 500); };
    await pane.press("Cancel");
    await pane.settle();
    over();
    expect(pane.turns()[0]).toContain(NOT_DONE);
  });
  it("forgets an approval that never arrived, once the server says that it still waits", async () => {
    let lost = true;
    pane.server.answer = (_method, _url, body) => { if (!body?.resolution || !lost) return undefined; lost = false; throw new TypeError("Failed to fetch"); };
    await pane.press("Publish map");
    await pane.settle();
    expect(pane.card()).toContain("Publish trams?");
    pane.server.forgetAll();
    await pane.focusWindow();
    expect(pane.turns()[0]).toContain(NOT_DONE);
  });
});

describe("a press after somebody else was first", () => {
  const refusing = (code: string, then: () => void) => { pane.server.answer = (_method, _url, body) => { if (!body?.resolution) return undefined; then(); return refusal(code, "Too late.", 409); }; };
  const ANSWERED = "This action was already answered. It will not run again.";
  const STOPPED = "This request was stopped, so the action was not done.";
  beforeEach(async () => { pane.server.hold(waits(TRAMS)); await pane.open("A"); });

  it.each([
    ["answered", "pending_resolved", ANSWERED, () => ended(TRAMS)],
    ["stopped", "pending_superseded", STOPPED, () => ended(TRAMS, { state: "interrupted", confirmations: [{ ...TRAMS, decision: "superseded" }] })],
  ])("says that it was %s, and still says so once the finished turn stands", async (_how, code, sentence, record) => {
    refusing(code, () => pane.server.hold(record()));
    await pane.press("Publish map");
    await pane.settle();
    expect(pane.card()).toBe("");
    expect(pane.turns()).toHaveLength(1);
    expect(pane.turns()[0]).toContain(sentence);
    expect(pane.text(), "one reason is enough").not.toContain("The request stopped. Recorded actions");
    await pane.focusWindow();
    expect(pane.text()).toContain(sentence);
    // It stays until the next message.
    pane.server.answer = (_method, url) => {
      if (url !== ANSWER) return undefined;
      pane.server.hold({ id: "sent-1", state: "completed", text: "Hello.", actions: [], incomplete: false });
      return lines({ type: "message", text: "Hello." });
    };
    await pane.send("Hello");
    expect(pane.text()).not.toContain(sentence);
  });
  it("says it beside the outcome that is still to come", async () => {
    refusing("pending_resolved", () => pane.server.hold(waits(TRAMS, { state: "running", pending: undefined })));
    await pane.press("Publish map");
    await pane.settle();
    expect(pane.text()).toContain(ANSWERED);
    expect(pane.text()).not.toContain("still settling");
    expect(pane.button("Check request outcome")).not.toBeNull();
  });
  it("says it in its own turn, never under the next card", async () => {
    pane.server.hold(waits(PARKS));
    refusing("pending_resolved", () => pane.server.hold(ended(TRAMS)));
    await pane.press("Publish map");
    await pane.settle();
    expect(pane.turns()).toHaveLength(2);
    expect(pane.turns()[0]).toContain(ANSWERED);
    expect(pane.turns()[1]).toContain("Publish parks?");
    expect(pane.turns()[1]).not.toContain(ANSWERED);
  });
  it("goes when the person closes it or clears the conversation", async () => {
    refusing("pending_resolved", () => pane.server.hold(ended(TRAMS)));
    await pane.press("Publish map");
    await pane.settle();
    await pane.press("Dismiss");
    expect(pane.text()).not.toContain(ANSWERED);
    expect(pane.turns()).toHaveLength(1);
  });
});

describe("a list that can't be read", () => {
  let broken = true;
  beforeEach(() => { broken = true; pane.server.hold(waits(TRAMS)); pane.server.answer = (_method, url) => url === LIST && broken ? refusal("internal", "Out of order", 500) : undefined; });

  it("is said on a map as it opens, until a later read brings what waits", async () => {
    await pane.open("A");
    expect(pane.text()).toContain(UNREAD);
    expect(pane.card()).toBe("");
    expect(conversation.get().waiting).toEqual([]);
    broken = false;
    await pane.focusWindow();
    expect(pane.text()).not.toContain(UNREAD);
    expect(pane.card()).toContain("Publish trams?");
  });
  it("is said for a record too, and there is no dot for it either", async () => {
    pane.server.answer = (_method, url) => url === RECORD && broken ? refusal("internal", "Out of order", 500) : undefined;
    await pane.open("A");
    expect(pane.text()).toContain(UNREAD);
    expect(conversation.get().waiting).toEqual([]);
  });
  it("is nobody's concern on a page that is no map, nor on the next page", async () => {
    await pane.open(null);
    expect(pane.text()).not.toContain(UNREAD);
    await pane.open("A");
    await pane.open(null);
    expect(pane.text()).not.toContain(UNREAD);
  });
  it("leaves the card where it stands when it fails later", async () => {
    broken = false;
    await pane.open("A");
    broken = true;
    await pane.focusWindow();
    expect(pane.card()).toContain("Publish trams?");
    expect(conversation.get().waiting).toHaveLength(1);
    expect(pane.text()).not.toContain(UNREAD);
  });
});

it("no page offers another map's action any more", async () => {
  pane.server.hold(waits(asked("buses", "B")), waits(asked("program", null)));
  for (const page of ["A", null]) {
    await pane.open(page);
    expect(pane.text()).not.toContain("Recover");
    expect(pane.text()).not.toContain("Publish");
  }
});
