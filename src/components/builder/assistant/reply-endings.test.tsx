import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecoveryAction, RunSnapshot } from "@/lib/assistant/runs";
import { conversation } from "./conversation-store";
import { asked, ended, held, lines, memoryStorage, refusal, streaming, waitingPane, waits } from "./testing/waiting-pane";

/**
 * How a reply ended, as the pane shows it: a grey line for what the person did
 * themselves and for what this page can't explain, and red only for what broke.
 */

vi.mock("next/link", () => ({ default: (props: React.ComponentProps<"a">) => <a {...props} /> }));

const SEND = "/api/assistant/messages", RUN = "/api/assistant/runs/sent-1";
const YOU = "You stopped this reply.", UNKNOWN = "This reply was interrupted.", STAYS = "What it had already done stays.", BROKE = "The assistant couldn’t answer.";
const CHANGE: RecoveryAction = { id: "c1", tool: "update_layer", label: "Updated the layer Parks", status: "succeeded", effects: { readOnly: false, writes: [{ resource: "layers", ids: ["l1"], collection: false }] } };
const OVERLOADED = { code: "assistant_provider", message: "The model provider answered with status 529.", detail: "overloaded_error" };

let pane: ReturnType<typeof waitingPane>, reply: ReturnType<typeof streaming>, end: Partial<RunSnapshot>;
const record = (over: Partial<RunSnapshot>): RunSnapshot => ({ id: "sent-1", state: "running", text: "", actions: [], incomplete: false, ...over });
/** Stop reaches the server at once, and the browser gives its stream up. */
const stop = async () => { await pane.press("Stop"); reply.cut(); await pane.settle(); };
const red = () => pane.container.querySelectorAll("[role=\"alert\"]").map((note) => note.textContent ?? "");
const later = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });

beforeEach(async () => {
  vi.stubGlobal("sessionStorage", memoryStorage()); conversation.resetForTests();
  pane = waitingPane(); reply = streaming(); end = {};
  pane.server.answer = (_method, url) => {
    if (url === SEND) { pane.server.hold(record({})); return reply.response; }
    if (url === `${RUN}/cancel`) pane.server.hold(record({ state: "interrupted", ...end }));
    return undefined;
  };
  await pane.open("A");
});
afterEach(() => { pane.close(); });

describe("a reply the person stopped", () => {
  it("says so in grey where not a word had come", async () => {
    await pane.send("Count the parks");
    await stop();
    expect(pane.turns()).toEqual([`Count the parks${YOU}`]);
    expect(red()).toEqual([]);
    expect(pane.container.querySelector("[data-turn-note]")?.textContent).toBe(YOU);
    expect(pane.announced()).toBe(YOU);
    expect(pane.box().disabled).toBe(false);
  });
  it("keeps the part that had come above that line, and the line with its reply", async () => {
    await pane.send("Count the parks");
    end = { text: "There are" };
    reply.say({ type: "message", text: "There are" });
    await pane.settle();
    await stop();
    expect(pane.turns()).toEqual([`Count the parks${"There are"}${YOU}`]);
    pane.server.answer = (_method, url) => { if (url !== SEND) return undefined; pane.server.hold(record({ id: "sent-2", state: "completed", text: "Twelve." })); return lines({ type: "message", text: "Twelve." }); };
    const now = performance.now(), passed = vi.spyOn(performance, "now").mockReturnValue(now + 1_000);
    await pane.send("Count them again");
    passed.mockRestore();
    expect(pane.turns()).toEqual([`Count the parks${"There are"}${YOU}`, "Count them againTwelve."]);
    // The model is told as well.
    expect(pane.server.sent("POST", SEND)[1].body?.history).toEqual([{ role: "user", text: "Count the parks" }, { role: "assistant", text: `There are\n\n${YOU}` }]);
  });
  it("says that what it had changed stays", async () => {
    await pane.send("Rename it");
    end = { actions: [CHANGE] };
    await stop();
    expect(pane.turns()[0]).toContain(`${YOU} ${STAYS}`);
    expect(red()).toEqual([]);
  });
  it("leaves a refused action and one without a known end red above the line", async () => {
    await pane.send("Rename both");
    end = { actions: [{ ...CHANGE, id: "c1", status: "refused" }, { ...CHANGE, id: "c2", status: "uncertain" }] };
    await stop();
    const marks = pane.container.querySelectorAll("[data-record-entry]");
    expect(marks.map((mark) => [mark.getAttribute("data-status"), mark.getAttribute("data-dropped")])).toEqual([["refused", null], ["uncertain", null]]);
    // Nothing is known to have been done.
    expect(pane.turns()[0]).toContain(YOU);
    expect(pane.turns()[0]).not.toContain(STAYS);
  });
  it("finds out by itself how an action on its way ended", async () => {
    await pane.send("Rename it");
    pane.server.answer = () => undefined;
    await stop();
    expect(pane.text()).not.toContain("still settling");
    pane.server.hold(record({ state: "interrupted", actions: [CHANGE] }));
    await later(150);
    await pane.settle();
    expect(pane.turns()[0]).toContain(`${YOU} ${STAYS}`);
    expect(pane.button("Check request outcome")).toBeNull();
  });
  it("says in grey that a longer one is still settling, and then who stopped it", async () => {
    await pane.send("Rename it");
    pane.server.answer = () => undefined;
    await stop();
    await later(1_500);
    await pane.settle();
    expect(pane.container.querySelector("[data-pane-note]")?.textContent).toContain("still settling");
    expect(pane.announced()).toContain("still settling");
    expect(red()).toEqual([]);
    pane.server.hold(record({ state: "interrupted", actions: [CHANGE] }));
    await pane.press("Check request outcome");
    await pane.settle();
    expect(pane.turns()).toEqual([expect.stringContaining(`${YOU} ${STAYS}`)]);
    expect(pane.text()).not.toContain("still settling");
  });
  it("keeps what one look has told when the next one finds the request gone", async () => {
    await pane.send("Rename it");
    reply.say({ type: "tool_call", id: "c1", tool: "update_layer", args: {}, label: "Updated the layer Parks" });
    await pane.settle();
    let looks = 0;
    pane.server.answer = (method, url) => {
      if (url === `${RUN}/cancel`) return refusal("internal", "Out of order", 500);
      return method === "GET" && url === RUN && ++looks === 1 ? Response.json(record({ text: "Renamed it.", actions: [CHANGE] })) : undefined;
    };
    pane.server.forgetAll();
    await stop();
    await later(150);
    await pane.settle();
    expect(looks).toBe(2);
    expect(pane.turns()).toEqual([expect.stringMatching(new RegExp(`Renamed it\\.${YOU} ${STAYS}$`))]);
    expect(pane.container.querySelector("[data-record-entry]")?.getAttribute("data-status")).toBe("succeeded");
    expect(pane.text()).not.toContain("uncertain");
  });
  it("keeps what the answer to the Stop has told, too", async () => {
    await pane.send("Rename it");
    pane.server.answer = (_method, url) => url === `${RUN}/cancel` ? Response.json(record({ text: "Renamed it.", actions: [CHANGE] })) : undefined;
    pane.server.forgetAll();
    await stop();
    expect(pane.turns()).toEqual([expect.stringMatching(new RegExp(`Renamed it\\.${YOU} ${STAYS}$`))]);
  });
  it.each<[string, "attempted" | "refused" | null, string | null, string]>([
    ["cut a read off that still ran", "attempted", "true", "The read was interrupted before completion."],
    ["came after the server had refused the read", "refused", null, "The action was refused."],
    ["has no answer that could tell", null, null, "The action was refused."],
  ])("is grey on a read only where it is known to be cut off: the Stop %s", async (_how, status, dropped, words) => {
    await pane.send("Count the parks");
    // This tab saw it begin, and hears of its end from the record alone.
    reply.say({ type: "tool_call", id: "q1", tool: "run_sql", args: {}, label: "Ran a query" });
    await pane.settle();
    const read = (status: RecoveryAction["status"]): RecoveryAction => ({ id: "q1", tool: "run_sql", label: "Ran a query", status, effects: { readOnly: true, writes: [] } });
    pane.server.answer = (_method, url) => {
      if (url !== `${RUN}/cancel`) return undefined;
      pane.server.hold(record({ state: "interrupted", actions: [read("refused")] }));
      return status ? Response.json(record({ actions: [read(status)] })) : refusal("internal", "Out of order", 500);
    };
    await stop();
    const line = pane.container.querySelector("[data-record-entry]")!;
    expect(line.getAttribute("data-dropped")).toBe(dropped);
    expect(line.textContent).toContain(words);
    expect(pane.turns()[0]).toContain(YOU);
  });
  it("says nothing of a Stop that came too late", async () => {
    await pane.send("Count the parks");
    end = { state: "completed", text: "Twelve." };
    await stop();
    expect(pane.turns()).toEqual(["Count the parksTwelve."]);
  });
  it("says so for a question that waited, with the action not done in grey", async () => {
    pane.server.hold(waits(asked("trams", "A")));
    await pane.focusWindow();
    await pane.press("Stop");
    await pane.settle();
    expect(pane.turns()[0]).toContain(YOU);
    expect(pane.container.querySelector("[data-record-entry]")?.getAttribute("data-dropped")).toBe("true");
    expect(red()).toEqual([]);
  });
  it("gives the words back in grey where the message had not gone out", async () => {
    pane.server.answer = (method, url) => method === "POST" && url === "/api/assistant/runs" ? held<Response | undefined>().promise : undefined;
    await pane.send("Count the parks");
    await pane.press("Stop");
    await pane.settle();
    expect(pane.turns()).toEqual([]);
    expect(pane.box().value).toBe("Count the parks");
    expect(pane.container.querySelector("[data-pane-note]")?.textContent).toBe("The message wasn't started. You can send it again.");
    expect(red()).toEqual([]);
  });
});

describe("an action the person said No to", () => {
  it("is grey in a reply that goes on", async () => {
    const trams = asked("trams", "A", { callId: "c1" });
    pane.server.hold(waits(trams));
    await pane.focusWindow();
    pane.server.answer = (_method, url, body) => {
      if (url !== SEND || !body?.resolution) return undefined;
      pane.server.hold(ended(trams, { text: "Left as it is.", actions: [{ id: "c1", tool: "publish_map", label: "Publish trams", status: "refused", decision: "declined" }] }));
      return lines({ type: "message", text: "Left as it is." });
    };
    await pane.press("Cancel");
    await pane.settle();
    expect(pane.turns()[0]).toContain("You cancelled it, so this was not done.");
    expect(pane.container.querySelector("[data-record-entry]")?.getAttribute("data-dropped")).toBe("true");
    expect(pane.container.querySelector("[data-turn-note]")).toBeNull();
    expect(red()).toEqual([]);
  });
});

describe("a reply this page can't follow to its end", () => {
  it("was interrupted, when its page was left and opened again", async () => {
    await pane.send("Rename it");
    pane.server.hold(record({ state: "interrupted", text: "I will", actions: [CHANGE] }));
    await pane.open(null, false);
    reply.cut();
    await pane.settle();
    expect(pane.turns()).toEqual([expect.stringMatching(new RegExp(`^Rename it.*I will${UNKNOWN} ${STAYS}$`))]);
    expect(red()).toEqual([]);
  });
  it("was interrupted, when somebody else ended its question", async () => {
    const trams = asked("trams", "A");
    pane.server.hold(waits(trams));
    await pane.focusWindow();
    pane.server.hold(ended(trams, { state: "interrupted", text: "", confirmations: [{ ...trams, decision: "superseded" }] }));
    await pane.focusWindow();
    expect(pane.turns()[0]).toContain(UNKNOWN);
    expect(red()).toEqual([]);
  });
  it("was interrupted, when the server has lost it, and its question stays", async () => {
    await pane.send("Count the parks");
    reply.say({ type: "message", text: "There are" });
    await pane.settle();
    pane.server.forgetAll();
    reply.cut();
    await pane.settle();
    expect(pane.turns()).toEqual([`Count the parksThere are${UNKNOWN}`]);
    expect(pane.button("Check request outcome")).toBeNull();
    expect(red()).toEqual([]);
  });
});

describe("a reply that broke", () => {
  /** As the server tells it: on the stream, and in its record. */
  const breaks = async (over: Partial<RunSnapshot> = {}, ...before: object[]) => {
    await pane.send("Count the parks");
    pane.server.hold(record({ state: "failed", error: OVERLOADED, ...over }));
    reply.say(...before, { type: "error", ...(over.error ?? OVERLOADED) }, { type: "done", reason: "error" });
    reply.end();
    await pane.settle();
  };
  const note = () => pane.container.querySelector("[data-reply-failure]")!;

  it.each<[string, Partial<RunSnapshot>, object[], string]>([
    ["before the first word", {}, [], "Count the parks"],
    ["in the middle", { text: "There are" }, [{ type: "message", text: "There are" }], "Count the parksThere are"],
  ])("%s says so once, with what the provider said out of the way", async (_when, over, before, above) => {
    await breaks(over, ...before);
    expect(pane.turns()).toEqual([`${above}${note().textContent}`]);
    expect(red()).toHaveLength(1);
    expect(note().querySelector("p")?.textContent).toBe(BROKE);
    expect(note().querySelector("details")?.textContent).toBe(`Technical detail${OVERLOADED.message}\n\n${OVERLOADED.detail}`);
    expect(pane.text()).not.toContain("(no reply)");
    expect(pane.text().split(BROKE)).toHaveLength(2);
  });
  it("keeps the reason the stream gave when the record is gone by then", async () => {
    await pane.send("Count the parks");
    pane.server.forgetAll();
    reply.say({ type: "message", text: "There are" }, { type: "error", ...OVERLOADED }, { type: "done", reason: "error" });
    reply.end();
    await pane.settle();
    expect(pane.turns()).toEqual([`Count the parksThere are${note().textContent}`]);
    expect(note().querySelector("p")?.textContent).toBe(BROKE);
    expect(note().querySelector("details")?.textContent).toContain(OVERLOADED.message);
    expect(pane.text()).not.toContain(UNKNOWN);
    // Nothing had been done, so it can be asked again.
    expect(pane.button("Try again")).not.toBeNull();
  });
  it("offers no second try when the record is gone and an action had run", async () => {
    await pane.send("Rename it");
    pane.server.forgetAll();
    reply.say({ type: "tool_call", id: "c1", tool: "update_layer", args: {}, label: "Updated the layer Parks" },
      { type: "tool_result", id: "c1", tool: "update_layer", ok: true, body: {}, outcome: "succeeded", label: "Updated the layer Parks", effects: CHANGE.effects }, { type: "error", ...OVERLOADED });
    reply.end();
    await pane.settle();
    expect(note().querySelector("p")?.textContent).toBe(BROKE);
    expect(pane.button("Try again")).toBeNull();
  });
  it("counts the provider's own limit as its failure", async () => {
    await breaks({ error: { code: "assistant_provider", message: "Your Anthropic account has no credit left." } });
    expect(note().querySelector("p")?.textContent).toBe(BROKE);
    expect(note().querySelector("details")?.textContent).toContain("no credit left");
  });
  it("keeps the sentence that says what to do", async () => {
    await breaks({ error: { code: "assistant_context_too_large", message: "Page context exceeds 64 KiB of UTF-8 JSON." } });
    expect(note().querySelector("p")?.textContent).toBe("Page context exceeds 64 KiB of UTF-8 JSON.");
    expect(pane.text()).not.toContain(BROKE);
  });
  it("keeps the red to its reply, and says it no second time under an older one", async () => {
    await breaks();
    pane.server.answer = (_method, url) => { if (url !== SEND) return undefined; pane.server.hold(record({ id: "sent-2", state: "completed", text: "Twelve." })); return lines({ type: "message", text: "Twelve." }); };
    const now = performance.now(), passed = vi.spyOn(performance, "now").mockReturnValue(now + 1_000);
    await pane.send("Count them again");
    passed.mockRestore();
    expect(pane.turns()[0]).toContain(BROKE);
    expect(pane.turns()[1]).toBe("Count them againTwelve.");
    expect(red()).toEqual([]);
    expect(pane.server.sent("POST", SEND)[1].body?.history).toEqual([{ role: "user", text: "Count the parks" }, { role: "assistant", text: BROKE }]);
  });
  it("goes when the person closes it, and leaves no reply unexplained", async () => {
    await breaks();
    await pane.press("Dismiss");
    expect(pane.turns()).toEqual(["Count the parks(no reply)"]);
  });
  it("stays red where the connection is gone, with the way to its outcome", async () => {
    await pane.send("Count the parks");
    pane.server.answer = () => { throw new TypeError("Failed to fetch"); };
    reply.cut();
    await pane.settle();
    expect(red()).toEqual(["The server did not answer."]);
    expect(pane.button("Check request outcome")).not.toBeNull();
  });
  it("shows why an answer was refused beside the card that is back", async () => {
    pane.server.hold(waits(asked("trams", "A")));
    await pane.focusWindow();
    pane.server.answer = (_method, _url, body) => body?.resolution ? refusal("authentication_busy", "Too many sign-ins just now. Try again.", 429) : undefined;
    await pane.press("Publish map");
    await pane.settle();
    expect(pane.card()).toContain("Publish trams?");
    expect(red()).toEqual(["Too many sign-ins just now. Try again."]);
  });
});
