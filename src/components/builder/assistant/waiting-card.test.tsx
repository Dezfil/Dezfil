import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { conversation } from "./conversation-store";
import { asked, ended, held, lines, memoryStorage, refusal, waitingPane, waits } from "./testing/waiting-pane";

/**
 * The card says what its button does and stands last in its turn, the box says
 * who is waited for, and a second press that was meant for what stood there
 * before does nothing: no approval of an unread question, no unsent draft.
 */

let pane: ReturnType<typeof waitingPane>, clock: number;
beforeEach(() => {
  vi.stubGlobal("sessionStorage", memoryStorage()); conversation.resetForTests(); pane = waitingPane();
  clock = 10_000; vi.spyOn(performance, "now").mockImplementation(() => clock);
});
afterEach(() => { vi.restoreAllMocks(); pane.close(); });

const TRAMS = asked("trams", "A"), PARKS = asked("parks", "A");
const answers = () => pane.server.sent("POST", "/api/assistant/messages").map((call) => call.body);
const buttonsOfCard = () => pane.container.querySelector("[data-confirmation]")!.querySelectorAll("button").map((button) => button.textContent);
const placeholder = () => pane.box().getAttribute("placeholder");

describe("the card", () => {
  it("says on its button what the button does, beside Cancel", async () => {
    pane.server.hold(waits(TRAMS));
    await pane.open("A");
    expect(buttonsOfCard()).toEqual(["Publish map", "Cancel"]);
  });
  it("can only be cancelled when its words are missing", async () => {
    pane.server.hold(waits({ ...TRAMS, confirmation: undefined }));
    await pane.open("A");
    expect(buttonsOfCard()).toEqual(["Cancel"]);
    expect(pane.card()).toContain("The action details could not be read. Cancel and try a new message.");
  });
  it("stands last in its turn, below the lines and the sentence that explains it", async () => {
    pane.server.hold(waits(TRAMS, { actions: [{ id: "c0", tool: "get_map", label: "Read the map Trams", status: "succeeded" } as never] }));
    await pane.open("A");
    expect(pane.turns()[0]).toMatch(/^Please do trams.*Read the map Trams.*About trams\..*Publish trams\?.*Cancel$/);
  });
});

describe("the box", () => {
  it("waits for the person while the card stands, and works once they have answered", async () => {
    pane.server.hold(waits(TRAMS));
    const reply = held<Response | undefined>();
    pane.server.answer = (_method, _url, body) => body?.resolution ? reply.promise : undefined;
    await pane.open("A");
    expect(pane.box().disabled).toBe(true);
    expect(placeholder()).toBe("Waiting for you…");
    expect(pane.button("Stop")).not.toBeNull();
    await pane.press("Cancel");
    expect(placeholder()).toBe("Working…");
    pane.server.hold(ended(TRAMS));
    reply.give(lines({ type: "message", text: "Left as it is." }));
    await pane.settle();
    expect(placeholder()).toBe("Ask the assistant…");
    expect(pane.box().disabled).toBe(false);
  });
  it("keeps an unsent draft out of sight meanwhile, and gives it back", async () => {
    await pane.open("B");
    await pane.type("Colour the parks");
    pane.server.hold(waits(TRAMS));
    await pane.open("A");
    expect(pane.box().value).toBe("");
    expect(placeholder()).toBe("Waiting for you…");
    pane.server.hold(ended(TRAMS));
    await pane.focusWindow();
    expect(pane.box().value).toBe("Colour the parks");
  });
});

describe("a second press", () => {
  const second = asked("poster", "A", { runId: TRAMS.runId, message: TRAMS.message });
  it("never approves the next question of the same request", async () => {
    pane.server.hold(waits(TRAMS));
    pane.server.answer = (_method, _url, body) => {
      const { pending } = (body?.resolution ?? {}) as { pending?: string };
      if (pending === "trams") { pane.server.hold(waits(second)); return lines({ type: "confirm_required", id: second.id, tool: second.tool, args: {}, confirmation: second.confirmation }); }
      if (pending !== "poster") return undefined;
      pane.server.hold(ended(second));
      return lines({ type: "message", text: "Both are public." });
    };
    await pane.open("A");
    // The first card takes a press at once.
    await pane.press("Publish map");
    await pane.settle();
    expect(pane.card()).toContain("Publish poster?");
    clock += 499;
    await pane.press("Publish map");
    await pane.press("Cancel");
    await pane.settle();
    expect(answers()).toHaveLength(1);
    expect(pane.card()).toContain("Publish poster?");
    clock += 1;
    await pane.press("Publish map");
    await pane.settle();
    expect(answers()).toEqual([{ resolution: { pending: "trams", approved: true } }, { resolution: { pending: "poster", approved: true } }]);
  });
  it("never approves the card that comes up after a refused one", async () => {
    pane.server.hold(waits(TRAMS), waits(PARKS));
    pane.server.answer = (_method, _url, body) => {
      if (!body?.resolution) return undefined;
      pane.server.hold(ended(TRAMS));
      return refusal("pending_resolved", "Too late.", 409);
    };
    await pane.open("A");
    await pane.press("Publish map");
    await pane.settle();
    expect(pane.card()).toContain("Publish parks?");
    clock += 200;
    await pane.press("Publish map");
    await pane.settle();
    expect(answers()).toHaveLength(1);
  });
  it("on Stop never sends the draft that stood hidden, by the button or by Enter", async () => {
    await pane.open("B");
    await pane.type("Colour the parks");
    pane.server.hold(waits(TRAMS));
    await pane.open("A");
    clock += 5_000;
    await pane.press("Stop");
    await pane.settle();
    expect(pane.box().value).toBe("Colour the parks");
    expect(pane.button("Send")!.disabled).toBe(false);
    clock += 499;
    await pane.submit();
    await pane.enter();
    expect(pane.server.sent("POST", "/api/assistant/runs")).toEqual([]);
    clock += 1;
    await pane.submit();
    expect(pane.server.sent("POST", "/api/assistant/runs")).toHaveLength(1);
  });
  it("does not hold back words the person has typed since", async () => {
    pane.server.hold(waits(TRAMS));
    await pane.open("A");
    await pane.press("Stop");
    await pane.settle();
    await pane.type("Colour the parks");
    await pane.enter();
    expect(pane.server.sent("POST", "/api/assistant/runs")).toHaveLength(1);
  });
});
