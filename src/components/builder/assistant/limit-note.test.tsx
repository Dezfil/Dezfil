import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ASSISTANT_ACCOUNT_CAPACITY, ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import { conversation } from "./conversation-store";
import { HostEvent } from "@/components/testing/dom-host";
import { asked, ended, lines, memoryStorage, refusal, waitingPane, waits } from "./testing/waiting-pane";

/**
 * A message that finds no free place names what holds the places, wherever it
 * waits: this is the one way to an action whose map is gone or that never had
 * one.
 */

vi.mock("next/link", () => ({ default: (props: React.ComponentProps<"a">) => <a {...props} /> }));

let pane: ReturnType<typeof waitingPane>, full: string | null;
const BUSES = asked("buses", "B"), PARKS = asked("parks", "C"), LOST = asked("poster", "deleted"), PROGRAM = asked("program", null);
beforeEach(async () => {
  vi.stubGlobal("sessionStorage", memoryStorage()); conversation.resetForTests(); pane = waitingPane();
  full = ASSISTANT_ACCOUNT_CAPACITY;
  pane.server.answer = (_method, url) => {
    if (url !== "/api/assistant/messages") return undefined;
    if (full) return refusal("assistant_capacity", full, 409);
    pane.server.hold({ id: "sent-2", state: "completed", text: "Coloured.", actions: [], incomplete: false });
    return lines({ type: "message", text: "Coloured." });
  };
});
afterEach(() => { pane.close(); });

const OWN = "You have four requests open, the most one person may.", ALL = "The assistant is at capacity: eight requests are open on this instance.";
const ANSWER = "Answer or cancel a waiting action, then send again.", WAIT = "Wait for one to finish, then send again.";
const rows = () => pane.container.querySelectorAll("[data-waiting-row]");
const inRow = (index: number, name: string) => rows()[index].descendants().find((element) => ["A", "BUTTON"].includes(element.tagName) && element.textContent === name) ?? null;
const press = async (index: number, name: string) => { await act(async () => { inRow(index, name)!.click(); }); await pane.settle(); };
const cancel = (index: number) => press(index, "Cancel");
/** A press well after the reply, not the second half of a double click. */
const again = async () => { const now = performance.now(); const later = vi.spyOn(performance, "now").mockReturnValue(now + 1_000); await pane.submit(); await pane.settle(); later.mockRestore(); };
const refused = async () => { await pane.open("A"); await pane.send("Colour the parks"); };

describe("a message that finds no free place", () => {
  it("names every waiting action, with a way to its map where it has one, and a Cancel", async () => {
    pane.server.hold(waits(BUSES), waits(PARKS), waits(LOST), waits(PROGRAM));
    await refused();
    expect(pane.text()).toContain(`${OWN} ${ANSWER}`);
    expect(rows().map((row) => row.textContent)).toEqual(["Publish buses?Open mapCancel", "Publish parks?Open mapCancel", "Publish poster?Open mapCancel", "Publish program?Cancel"]);
    expect(rows().map((_row, index) => inRow(index, "Open map")?.getAttribute("href") ?? null)).toEqual(["/maps/B", "/maps/C", "/maps/deleted", null]);
    // The words are kept for the next try.
    expect(pane.box().value).toBe("Colour the parks");
    full = ERROR_CATALOGUE.assistant_capacity;
    await again();
    expect(pane.text()).toContain(`${ALL} ${ANSWER}`);
  });
  it("says to wait when nothing waits for the person", async () => {
    await refused();
    expect(pane.text()).toContain(`${OWN} ${WAIT}`);
    expect(rows()).toHaveLength(0);
  });
  it("says neither when that can't be read", async () => {
    pane.server.hold(waits(BUSES));
    const usual = pane.server.answer;
    await pane.open("A");
    pane.server.answer = (method, url, body) => url === "/api/assistant/pending" ? refusal("internal", "Out of order", 500) : usual(method, url, body);
    await pane.send("Colour the parks");
    expect(pane.text()).toContain(OWN);
    expect(pane.text()).not.toContain(ANSWER);
    expect(pane.text()).not.toContain(WAIT);
  });
});

describe("a row's Cancel", () => {
  it("ends that action, not done, and the message can be sent", async () => {
    pane.server.hold(waits(BUSES), waits(PROGRAM));
    await refused();
    await cancel(1);
    expect(pane.server.sent("DELETE", "/api/assistant/runs/run-program")).toHaveLength(1);
    expect(rows().map((row) => row.textContent)).toEqual(["Publish buses?Open mapCancel"]);
    expect(conversation.get().waiting.map(({ id }) => id), "the dots follow the same list").toEqual(["buses"]);
    full = null;
    await again();
    expect(pane.turns().at(-1)).toContain("Coloured.");
    expect(pane.text()).not.toContain(OWN);
  });
  it("takes the note with the last row", async () => {
    pane.server.hold(waits(BUSES));
    await refused();
    await cancel(0);
    expect(pane.text()).not.toContain(OWN);
    expect(pane.text()).not.toContain(WAIT);
    expect(pane.box().value).toBe("Colour the parks");
  });
  it("says so when it fails, and can be pressed again", async () => {
    pane.server.hold(waits(BUSES), waits(PARKS));
    await refused();
    const usual = pane.server.answer;
    pane.server.answer = (method, url, body) => method === "DELETE" && url.endsWith("run-buses") ? refusal("internal", "Out of order", 500) : usual(method, url, body);
    await cancel(0);
    expect(rows()[0].textContent).toBe("Publish buses?Couldn't cancel it. Try again.Open mapCancel");
    expect(rows()[1].textContent).not.toContain("Couldn't");
    pane.server.answer = usual;
    await cancel(0);
    expect(rows().map((row) => row.textContent)).toEqual(["Publish parks?Open mapCancel"]);
  });
  it("only takes the row away when the action was answered somewhere else", async () => {
    pane.server.hold(waits(BUSES), waits(PARKS), waits(PROGRAM));
    await refused();
    const usual = pane.server.answer;
    pane.server.answer = (method, url, body) => method === "DELETE" && url.endsWith("run-buses") ? refusal("assistant_run_state", "This operation is not available in the current run state.", 409) : usual(method, url, body);
    pane.server.hold(waits(BUSES, { state: "running", pending: undefined }));
    await cancel(0);
    pane.server.hold(ended(PARKS));
    await cancel(0);
    expect(rows().map((row) => row.textContent)).toEqual(["Publish program?Cancel"]);
    expect(pane.text()).not.toContain("Couldn't cancel it");
  });
  it("ends nothing of a request that was answered somewhere else and asks again: its next question takes the row, and waits on its own map", async () => {
    const NEXT = asked("poster", "B", { runId: BUSES.runId, message: BUSES.message });
    pane.server.hold(waits(BUSES), waits(PARKS));
    await pane.open("B");
    await refused();
    const usual = pane.server.answer;
    pane.server.answer = (method, url, body) => method === "DELETE" ? refusal("assistant_run_state", "This operation is not available in the current run state.", 409) : usual(method, url, body);
    pane.server.hold(waits(NEXT));
    await cancel(0);
    expect(rows().map((row) => row.textContent)).toEqual(["Publish poster?Open mapCancel", "Publish parks?Open mapCancel"]);
    expect(pane.turns(), "no turn is finished with that").toEqual([]);
    expect(conversation.get().waiting.map(({ id }) => id)).toEqual(["poster", "parks"]);
    expect(conversation.remembered).toEqual([expect.objectContaining({ runId: BUSES.runId, actionId: "poster" })]);
    await pane.open("B");
    expect(pane.card()).toContain("Publish poster?");
  });
  it("finishes a turn this tab has shown, at once and with nothing of it left to remember, though its map is gone", async () => {
    const kept = () => sessionStorage.getItem("dezfil.assistant.waiting") ?? "";
    pane.server.hold(waits(LOST), waits(BUSES));
    await pane.open("deleted");
    await refused();
    expect(kept()).toContain(LOST.message);
    await cancel(0);
    expect(pane.turns()).toEqual([expect.stringMatching(/^Please do poster.*You stopped the request, so this was not done\./)]);
    expect(conversation.remembered).toEqual([]);
    expect(kept()).toBe("");
    // One it never showed leaves with its row.
    await cancel(0);
    expect(pane.turns()).toHaveLength(1);
  });
  it("finishes it too when the server knows nothing of it, or it had ended before", async () => {
    pane.server.hold(waits(BUSES), waits(PARKS));
    await pane.open("B"); await pane.open("C");
    await refused();
    expect(conversation.remembered).toHaveLength(2);
    pane.server.records.delete(BUSES.runId);
    await cancel(0);
    expect(conversation.remembered.map((turn) => turn.runId)).toEqual([PARKS.runId]);
    expect(pane.turns()).toEqual([expect.stringMatching(/^Please do buses.*The server no longer holds this request\./)]);
    const usual = pane.server.answer;
    pane.server.answer = (method, url, body) => method === "DELETE" ? refusal("assistant_run_state", "This operation is not available in the current run state.", 409) : usual(method, url, body);
    pane.server.hold(ended(PARKS));
    await cancel(0);
    expect(conversation.remembered).toEqual([]);
    expect(pane.turns()).toEqual([expect.stringContaining("Please do buses"), expect.stringContaining("Done with parks.")]);
  });
  it("doesn't call it undone when this tab had confirmed it and the server knows nothing of it", async () => {
    pane.server.hold(waits(BUSES));
    await pane.open("B");
    await refused();
    conversation.approving(BUSES.runId, true);
    pane.server.records.delete(BUSES.runId);
    await cancel(0);
    expect(pane.turns()).toEqual([expect.stringContaining("The outcome is uncertain. Check the affected data.")]);
    expect(pane.text()).not.toContain("was not done");
  });
});

it("the way to a map closes the note behind the person", async () => {
  pane.server.hold(waits(BUSES), waits(PARKS));
  await refused();
  await press(0, "Open map");
  expect(pane.text()).not.toContain(OWN);
});

describe("where the message stands in the conversation", () => {
  const note = () => pane.container.querySelector("[data-limit-note]")!, conversationOf = () => pane.container.querySelector("[data-transcript]")!;
  /** The host lays nothing out, so this does: a finished turn is 100 high, the
   * message 60 and each of its rows 100 more. */
  const layOut = (room: number) => {
    const box = conversationOf(), turns = () => box.querySelectorAll("[data-turn]").length * 100, end = () => Math.max(0, turns() + (note() ? 60 + rows().length * 100 : 0) - room);
    let at = 0;
    const shown = () => Math.min(at, end()), scrollTo = ({ top }: { top: number }) => { at = Math.max(0, Math.min(top, end())); box.dispatchEvent(new HostEvent("scroll")); };
    Object.defineProperties(box, {
      clientHeight: { get: () => room }, scrollHeight: { get: () => end() + room }, scrollTop: { get: shown },
      scrollTo: { value: scrollTo }, getBoundingClientRect: { value: () => ({ top: 0 }) },
    });
    const seen = vi.spyOn(Object.getPrototypeOf(box), "getBoundingClientRect").mockImplementation(function (this: unknown) { return { top: this === note() ? turns() - shown() : 0 }; });
    laidOut.push(() => seen.mockRestore());
    return { shown, top: () => turns() - shown(), scrollBy: (by: number) => scrollTo({ top: shown() + by }) };
  };
  const laidOut: (() => void)[] = [];
  afterEach(() => { for (const undo of laidOut.splice(0)) undo(); });
  const talked = (turns: number) => conversation.set({ turns: Array.from({ length: turns }, (_, i) => ({ role: "assistant" as const, text: `Reply ${i}.`, runId: `earlier-${i}` })) });

  it("begins at its first line where it doesn't fit, and a Cancel leaves the place alone", async () => {
    pane.server.hold(waits(BUSES), waits(PARKS), waits(LOST), waits(PROGRAM));
    await pane.open("B");
    talked(6);
    await pane.open("A");
    const place = layOut(150);
    await pane.send("Colour the parks");
    expect(rows()).toHaveLength(4);
    expect(place.top(), "the sentence that says why").toBe(0);
    // On to the rows further down. This tab had shown the action of the first
    // one, so its finished turn comes in above.
    place.scrollBy(80);
    await cancel(0);
    expect(pane.turns()).toHaveLength(7);
    expect(place.top()).toBe(-80);
    await cancel(2);
    expect(place.top()).toBe(-80);
  });
  it("is at the end of the conversation where it fits, and so is every turn after it", async () => {
    pane.server.hold(waits(BUSES));
    await pane.open("A");
    talked(6);
    await pane.settle();
    const place = layOut(400);
    await pane.send("Colour the parks");
    expect(rows()).toHaveLength(1);
    expect(place.shown()).toBe(6 * 100 + 160 - 400);
    full = null;
    await again();
    expect(pane.turns()).toHaveLength(7);
    expect(place.shown()).toBe(7 * 100 - 400);
  });
});
