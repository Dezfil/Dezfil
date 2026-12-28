import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ASSISTANT_ACCOUNT_CAPACITY } from "@/lib/api/error-catalogue";
import { conversation } from "./conversation-store";
import { layOut } from "./testing/laid-out";
import { asked, lines, memoryStorage, refusal, waitingPane, waits } from "./testing/waiting-pane";

/**
 * A card's first line names what its button does. Where the conversation has no
 * room for the whole card, that line shows and not the buttons alone: nobody
 * may agree to something they were not shown.
 */

vi.mock("next/link", () => ({ default: (props: React.ComponentProps<"a">) => <a {...props} /> }));

let pane: ReturnType<typeof waitingPane>, laid: ReturnType<typeof layOut>;
const TRAMS = asked("trams", "A"), CARD = 260;
const place = (room: number) => { laid = layOut(pane.container, { room, card: CARD }); };
/** Waits on the map A, with six finished turns before it. */
beforeEach(() => {
  vi.stubGlobal("sessionStorage", memoryStorage()); conversation.resetForTests(); pane = waitingPane();
  conversation.set({ turns: Array.from({ length: 6 }, (_, i) => ({ role: "assistant" as const, text: `Reply ${i}.`, runId: `earlier-${i}` })) });
});
afterEach(() => { laid.undo(); pane.close(); });
const comesIn = async () => { pane.server.hold(waits(TRAMS)); await pane.focusWindow(); expect(pane.card()).toContain("Publish trams?"); };
const atItsEnd = () => { expect(laid.end()).toBeGreaterThan(0); expect(laid.shown()).toBe(laid.end()); };

/** The answer to a message is a question; then its record is read, which says that something is missing from it. */
const asks = async () => {
  pane.server.answer = (_method, url, body) => {
    if (url !== "/api/assistant/messages") return undefined;
    const action = { ...TRAMS, runId: String(body!.runId), message: "Publish the trams" };
    pane.server.hold(waits(action, { incomplete: true }));
    return lines({ type: "message", text: "Shall I?" }, { type: "confirm_required", id: action.id, tool: action.tool, args: {}, confirmation: action.confirmation });
  };
  await pane.send("Publish the trams");
  expect(pane.card()).toContain("Publish trams?");
  expect(pane.text()).toContain("Some text or arguments were omitted from this recovery record.");
};

describe("a card the conversation has no room for begins at its first line", () => {
  it("as the page opens", async () => {
    place(150);
    pane.server.hold(waits(TRAMS));
    await pane.open("A");
    expect(pane.card()).toContain("Publish trams?");
    expect(laid.topOf.card()).toBe(0);
  });
  it("as it comes in while the pane is open", async () => {
    place(150);
    await pane.open("A");
    await comesIn();
    expect(laid.topOf.card()).toBe(0);
  });
  it("as the answer to a message, with a line that comes in under it", async () => {
    place(150);
    await pane.open("A");
    await asks();
    expect(laid.topOf.card()).toBe(0);
  });
  it("when the conversation gets lower, and shows its end once there is room again", async () => {
    place(400);
    await pane.open("A");
    await comesIn();
    atItsEnd();
    await laid.resize(120);
    expect(laid.topOf.card()).toBe(0);
    await laid.resize(300);
    atItsEnd();
  });
  it("also above the limit message, which would show its own first line", async () => {
    place(150);
    pane.server.answer = (_method, url) => url === "/api/assistant/messages" ? refusal("assistant_capacity", ASSISTANT_ACCOUNT_CAPACITY, 409) : undefined;
    pane.server.hold(waits(asked("buses", "B")));
    await pane.open("A");
    await pane.send("Colour the parks");
    expect(laid.topOf.note()).toBe(0);
    await pane.type("");
    await comesIn();
    expect(pane.container.querySelector("[data-limit-note]")).not.toBeNull();
    expect(laid.topOf.card()).toBe(0);
  });
});

describe("the conversation around a card", () => {
  it("shows its end where the card fits", async () => {
    place(300);
    pane.server.hold(waits(TRAMS));
    await pane.open("A");
    atItsEnd();
  });
  it("shows the line that comes in under a card, where both fit", async () => {
    place(320);
    await pane.open("A");
    await asks();
    atItsEnd();
  });
  it("stays where the person has it while nothing new is said", async () => {
    place(150);
    pane.server.hold(waits(TRAMS));
    await pane.open("A");
    laid.scrollBy(110);
    await pane.focusWindow();
    await act(async () => { conversation.set({ turns: [{ role: "assistant", text: "Earlier still.", runId: "before" }, ...conversation.get().turns] }); });
    expect(pane.turns()).toHaveLength(8);
    expect(laid.topOf.card(), "the buttons are where they were").toBe(-110);
  });
});
