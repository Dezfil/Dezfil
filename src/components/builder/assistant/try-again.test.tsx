import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssistantContext } from "@/lib/assistant/context";
import type { RecoveryAction, RunSnapshot } from "@/lib/assistant/runs";
import { HostEvent } from "@/components/testing/dom-host";
import { conversation } from "./conversation-store";
import type { PageFacts } from "./talking-about";
import { asked, documentEditor, held, lines, memoryStorage, refusal, waitingPane, waits } from "./testing/waiting-pane";

/**
 * Try again under a reply that broke. The question stands in the conversation
 * once and reaches the model once, whatever becomes of the second try.
 */

vi.mock("next/link", () => ({ default: (props: React.ComponentProps<"a">) => <a {...props} /> }));

const SEND = "/api/assistant/messages", RESERVE = "/api/assistant/runs", BROKE = "The assistant couldn’t answer.", QUESTION = "Count the parks";
const OVERLOADED = { code: "assistant_provider", message: "The model provider answered with status 529." };
const CHANGED: RecoveryAction = { id: "c1", tool: "update_layer", label: "Updated the layer Parks", status: "succeeded", effects: { readOnly: false, writes: [{ resource: "layers", ids: ["l1"], collection: false }] } };

let pane: ReturnType<typeof waitingPane>, clock: number;
/** What becomes of each message the server takes, in order. */
let outcomes: Partial<RunSnapshot>[];
const fails: Partial<RunSnapshot> = { state: "failed", error: OVERLOADED }, says = (text: string): Partial<RunSnapshot> => ({ state: "completed", text });
const serve = () => {
  pane.server.answer = (_method, url, body) => {
    if (url !== SEND) return undefined;
    const record: RunSnapshot = { id: String(body?.runId), state: "running", text: "", actions: [], incomplete: false, ...outcomes.shift() };
    pane.server.hold(record);
    return record.error ? lines({ type: "error", ...record.error }) : lines({ type: "message", text: record.text });
  };
};
const sent = () => pane.server.sent("POST", SEND).map((call) => call.body!);
const offered = () => pane.button("Try again") !== null;
/** A press that is no second half of the last one. */
const again = async () => { clock += 1_000; await pane.press("Try again"); await pane.settle(); };
const times = (words: string) => pane.text().split(words).length - 1;

beforeEach(() => {
  vi.stubGlobal("sessionStorage", memoryStorage()); conversation.resetForTests();
  clock = 10_000; vi.spyOn(performance, "now").mockImplementation(() => clock);
  outcomes = [fails]; pane = waitingPane(); serve();
});
afterEach(() => { pane.close(); vi.restoreAllMocks(); });
const broken = async () => { await pane.open("A"); await pane.send(QUESTION); };

describe("Try again", () => {
  it("asks the same question in the place of the failed reply, and leaves what was typed anew", async () => {
    outcomes = [says("Hello."), fails, says("Twelve.")];
    await pane.open("A");
    await pane.send("Hi");
    clock += 1_000;
    await pane.send(QUESTION);
    expect(pane.turns()).toEqual(["HiHello.", expect.stringMatching(`^${QUESTION}${BROKE}`)]);
    await pane.type("Something else");
    await again();
    expect(pane.turns()).toEqual(["HiHello.", `${QUESTION}Twelve.`]);
    expect(pane.box().value).toBe("Something else");
    expect(sent()).toHaveLength(3);
    const history = [{ role: "user", text: "Hi" }, { role: "assistant", text: "Hello." }];
    expect(sent().slice(1).map(({ message, history }) => ({ message, history }))).toEqual([{ message: QUESTION, history }, { message: QUESTION, history }]);
    expect(offered()).toBe(false);
  });
  it("can fail again, and be pressed again", async () => {
    outcomes = [fails, fails, says("Twelve.")];
    await broken();
    await again();
    expect(times(QUESTION)).toBe(1);
    expect(times(BROKE)).toBe(1);
    await again();
    expect(pane.turns()).toEqual([`${QUESTION}Twelve.`]);
    expect(sent().map((body) => body.history)).toEqual([[], [], []]);
  });
  it("makes one request of two quick presses, also when the first fails at once", async () => {
    outcomes = [fails, fails, says("Twelve.")];
    await broken();
    clock += 1_000;
    const button = pane.button("Try again")!, click = () => button.dispatchEvent(new HostEvent("click", { bubbles: true, cancelable: true }));
    await act(async () => { click(); click(); });
    await pane.settle();
    expect(sent()).toHaveLength(2);
    // It has failed, and the button stands under the second half of a double click.
    clock += 200;
    await pane.press("Try again");
    await pane.settle();
    expect(sent()).toHaveLength(2);
    await again();
    expect(sent()).toHaveLength(3);
  });
  it("does not let the second Enter stop what the first one began", async () => {
    await broken();
    const reply = held<Response | undefined>();
    pane.server.answer = (_method, url) => url === SEND ? reply.promise : undefined;
    await again();
    const enter = () => act(async () => { pane.button("Stop")!.dispatchEvent(Object.assign(new HostEvent("click", { bubbles: true, cancelable: true }), { detail: 0 })); });
    const stops = () => pane.server.sent("POST", `${RESERVE}/sent-2/cancel`).length;
    clock += 100;
    await enter();
    expect(stops()).toBe(0);
    clock += 1_000;
    await enter();
    expect(stops()).toBe(1);
  });
  it("is not offered where the reply had changed something", async () => {
    outcomes = [{ ...fails, actions: [CHANGED] }];
    await broken();
    expect(pane.text()).toContain(BROKE);
    expect(offered()).toBe(false);
  });
  it("is not offered while the outcome is not known, but the way to it is", async () => {
    await pane.open("A");
    pane.server.answer = (_method, url) => { if (url === SEND || url.endsWith("/sent-1")) throw new TypeError("Failed to fetch"); return undefined; };
    await pane.send(QUESTION);
    expect(offered()).toBe(false);
    expect(pane.button("Check request outcome")).not.toBeNull();
  });
  it("goes with the next question, and with the note", async () => {
    outcomes = [fails, says("Hello."), fails];
    await broken();
    clock += 1_000;
    await pane.send("Hi");
    expect(pane.text()).toContain(BROKE);
    expect(offered()).toBe(false);
    clock += 1_000;
    await pane.send("And now?");
    expect(offered()).toBe(true);
    await act(async () => { pane.container.querySelectorAll("[aria-label=\"Dismiss\"]").at(-1)!.click(); });
    expect(offered()).toBe(false);
  });
  it("gives way to an action that waits here, and to another map", async () => {
    await broken();
    await pane.open("B");
    expect(offered()).toBe(false);
    pane.server.hold(waits(asked("trams", "A")));
    await pane.open("A");
    expect(pane.card()).toContain("Publish trams?");
    expect(offered()).toBe(false);
  });
  it("is there after a No, but not for the second half of that press", async () => {
    pane.server.hold(waits(asked("trams", "A")));
    await pane.open("A");
    pane.server.answer = (_method, url, body) => {
      if (url !== SEND) return undefined;
      const id = body?.resolution ? "run-trams" : String(body?.runId);
      pane.server.hold({ id, text: "", incomplete: false, ...(body?.resolution ? { actions: [{ ...CHANGED, status: "refused", decision: "declined" }], state: "failed", error: OVERLOADED } : { actions: [], state: "completed" }) } as RunSnapshot);
      return lines({ type: "done", reason: "error" });
    };
    // Asked in this tab, so that it knows what the question was about.
    conversation.set((s) => ({ live: { ...s.live, about: { page: "builder", mapId: "A", layerId: null } } }));
    await pane.press("Cancel");
    await pane.settle();
    expect(offered()).toBe(true);
    await pane.press("Try again");
    await pane.settle();
    expect(sent()).toHaveLength(1);
    await again();
    expect(sent()).toHaveLength(2);
  });
});

describe("a second try that was never taken", () => {
  const back = () => {
    expect(pane.turns()).toEqual([expect.stringMatching(`^${QUESTION}${BROKE}`)]);
    expect(pane.box().value).toBe("Something else");
    expect(offered()).toBe(true);
  };
  const usual = () => pane.server.answer;
  it("puts the failed reply back when it was stopped before it went out", async () => {
    await broken();
    await pane.type("Something else");
    const serving = usual();
    pane.server.answer = (method, url, body) => method === "POST" && url === RESERVE ? held<Response | undefined>().promise : serving(method, url, body);
    await again();
    expect(pane.turns()).toEqual([QUESTION]);
    await pane.press("Stop");
    await pane.settle();
    back();
    expect(sent()).toHaveLength(1);
    expect(pane.container.querySelector("[data-pane-note]")?.textContent).toContain("wasn't started");
    pane.server.answer = serving; outcomes = [says("Twelve.")];
    await again();
    expect(pane.turns()).toEqual([`${QUESTION}Twelve.`]);
  });
  it("puts it back beside the reason why the server did not take it", async () => {
    await broken();
    await pane.type("Something else");
    pane.server.answer = (_method, url) => url === SEND ? refusal("assistant_model_not_offered", "This instance does not offer that model.", 400) : undefined;
    await again();
    back();
    expect(pane.text()).toContain("This instance does not offer that model.");
  });
  it("puts it back when the map takes no work any more", async () => {
    const { editor, sequence } = documentEditor();
    pane.close(); vi.stubGlobal("sessionStorage", memoryStorage());
    pane = waitingPane(editor); serve(); outcomes = [fails];
    await broken();
    await pane.type("Something else");
    sequence.halt();
    await again();
    back();
    expect(sent()).toHaveLength(1);
  });
});

describe("a second try that was taken", () => {
  it("stands alone once it was stopped", async () => {
    await broken();
    pane.server.answer = (_method, url) => {
      if (url === `${RESERVE}/sent-2/cancel`) pane.server.hold({ id: "sent-2", state: "interrupted", text: "", actions: [], incomplete: false });
      if (url !== SEND) return undefined;
      pane.server.hold({ id: "sent-2", state: "running", text: "", actions: [], incomplete: false });
      return held<Response | undefined>().promise;
    };
    await again();
    await pane.press("Stop");
    await pane.settle();
    expect(pane.turns()).toEqual([`${QUESTION}You stopped this reply.`]);
    expect(offered()).toBe(false);
  });
  it("does not bring the old reply back when the server has lost it", async () => {
    await broken();
    pane.server.answer = (_method, url) => { if (url === SEND) { pane.server.forgetAll(); throw new TypeError("Failed to fetch"); } return undefined; };
    await again();
    expect(pane.turns()).toEqual([`${QUESTION}This reply was interrupted.`]);
    expect(offered()).toBe(false);
  });
});

describe("what it asks about", () => {
  const map = (layer: string | null): AssistantContext => ({ page: "builder", mapId: "A", selectedLayerId: layer });
  const layers = (...layerIds: string[]): PageFacts => ({ page: "builder", mapName: "M", selectedLayerName: null, layerIds });
  const text = (draft: string, mark: symbol): [AssistantContext, PageFacts] => [{ page: "sql", draft, selection: null, lastExecution: null }, { page: "sql", draft, edited: false, execution: null, text: mark }];
  const step = (id: string | null, ...stepIds: string[]): [AssistantContext, PageFacts] => [{ page: "workflow", recipeId: "w1", selectedStepId: id, lastRunId: null }, { page: "workflow", workflowName: "W", selectedStepLabel: null, run: null, stepIds }];
  const about = async () => { outcomes = [says("Twelve.")]; await again(); return sent().at(-1)!.context; };
  const T1 = Symbol("text"), T2 = Symbol("text");

  it("is the layer it was asked about, when another one is selected, and goes with it", async () => {
    await pane.show(map("a"), layers("a", "b"));
    await pane.send(QUESTION);
    await pane.show(map("b"), layers("b"));
    expect(offered()).toBe(false);
    await pane.show(map("b"), layers("a", "b"));
    expect(await about()).toEqual(map("a"));
  });
  it("is the text in the editor as it is now, and goes when another one is opened", async () => {
    await pane.show(...text("SELECT 1", T1));
    await pane.send(QUESTION);
    await pane.show(...text("SELECT 3", T2));
    expect(offered()).toBe(false);
    await pane.show(...text("SELECT 2", T1));
    expect(await about()).toEqual(text("SELECT 2", T1)[0]);
  });
  it("is the statement that was selected then, whatever is selected now", async () => {
    const two = (selection: string, draft = "SELECT 1; SELECT 2"): [AssistantContext, PageFacts] => { const [context, facts] = text(draft, T1); return [{ ...context, selection } as AssistantContext, facts]; };
    await pane.show(...two("SELECT 1"));
    await pane.send(QUESTION);
    await pane.show(...two("SELECT 2", "SELECT 7; SELECT 2"));
    expect(offered()).toBe(false);
    await pane.show(...two("SELECT 2"));
    expect(await about()).toEqual(two("SELECT 1")[0]);
  });
  it("is the node it was asked about, and goes with it", async () => {
    await pane.show(...step("s1", "s1", "s2"));
    await pane.send(QUESTION);
    await pane.show(...step(null, "s2"));
    expect(offered()).toBe(false);
    await pane.show(...step("s2", "s1", "s2"));
    expect(await about()).toEqual(step("s1")[0]);
  });
});
