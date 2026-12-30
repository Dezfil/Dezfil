import { describe, expect, it } from "vitest";
import type { AssistantContext } from "@/lib/assistant/context";
import type { RecoveryAction, WaitingAction } from "@/lib/assistant/runs";
import { aboutOf, askAgain, mayAskAgain, stillAbout } from "./ask-again";
import { emptyTurn, type Turn } from "./assistant-turn-state";
import type { PageFacts } from "./talking-about";

/** Try again must never do a thing twice, and asks about the same thing or
 * about nothing. */
const BROKE = { code: "assistant_provider", message: "Overloaded." };
const READS = { readOnly: true, writes: [] }, CHANGES = { readOnly: false, writes: [{ resource: "layers" as const, ids: ["l1"], collection: false }] };
type Action = Pick<RecoveryAction, "status" | "effects">;

describe("whether a failed question may be asked again", () => {
  it.each<[string, Action[], boolean]>([
    ["nothing was done", [], true],
    ["it only read", [{ status: "succeeded", effects: READS }, { status: "succeeded", effects: READS }], true],
    ["a change was refused, or said No to", [{ status: "refused", effects: CHANGES }], true],
    ["it changed something", [{ status: "succeeded", effects: READS }, { status: "succeeded", effects: CHANGES }], false],
    ["it did what names nothing it writes", [{ status: "succeeded", effects: { readOnly: false, writes: [] } }], false],
    ["it did what does not say whether it changes", [{ status: "succeeded" }], false],
    ["a change went to a job", [{ status: "accepted", effects: CHANGES }], false],
    ["a job runs, whatever it does", [{ status: "accepted", effects: READS }], false],
    ["the end of a change is not known", [{ status: "uncertain", effects: CHANGES }], false],
    ["an action was begun and never ended", [{ status: "attempted", effects: CHANGES }], false],
    ["a read was begun and never ended", [{ status: "attempted", effects: READS }], false],
  ])("%s", (_how, actions, may) => { expect(mayAskAgain(BROKE, actions)).toBe(may); });

  it.each(["assistant_auth", "assistant_key_changed", "assistant_disabled", "assistant_recovery_limit", "assistant_submission_too_large", "assistant_context_too_large", "assistant_capacity", "assistant_reservation_limit", "authentication_required", "pane", "something_new"])(
    "not where it ended with %s, which asking again would meet again", (code) => { expect(mayAskAgain({ code, message: "" }, [])).toBe(false); });
  it("not where it did not break", () => { expect(mayAskAgain(undefined, [])).toBe(false); });
});

const map = (layer: string | null, mapId = "m1"): AssistantContext => ({ page: "builder", mapId, selectedLayerId: layer, appearance: "dark" });
const layers = (...layerIds: string[]): PageFacts => ({ page: "builder", mapName: "M", selectedLayerName: null, layerIds });
const flow = (step: string | null, run: string | null = null, recipeId = "w1"): AssistantContext => ({ page: "workflow", recipeId, selectedStepId: step, lastRunId: run });
const steps = (...stepIds: string[]): PageFacts => ({ page: "workflow", workflowName: "W", selectedStepLabel: null, run: null, stepIds });
const sql = (draft: string, selection: string | null = null): AssistantContext => ({ page: "sql", draft, selection, lastExecution: null });
const T1 = Symbol("text"), T2 = Symbol("text");
const editor = (draft: string, text?: symbol): PageFacts => ({ page: "sql", draft, edited: false, execution: null, text });

describe("what it is about", () => {
  type Page = [AssistantContext | undefined, PageFacts | undefined];
  it.each<[string, Page, Page, AssistantContext | null]>([
    ["the layer, still selected", [map("a"), layers("a", "b")], [map("a"), layers("a", "b")], map("a")],
    ["the layer, with another one selected now", [map("a"), layers("a", "b")], [map("b"), layers("a", "b")], map("a")],
    ["the layer, which is gone", [map("a"), layers("a", "b")], [map("b"), layers("b")], null],
    ["the layer, on a page that does not know its layers yet", [map("a"), layers("a")], [map("a"), undefined], null],
    ["the map alone, with a layer selected now", [map(null), layers("a")], [map("a"), layers("a")], map(null)],
    ["another map", [map(null), layers()], [map(null, "m2"), layers()], null],
    ["a map, from the SQL page", [map(null), layers()], [sql(""), editor("", T1)], null],
    ["the node, with another one selected and a run since", [flow("s1", "r1"), steps("s1", "s2")], [flow("s2", "r2"), steps("s1", "s2")], flow("s1", "r2")],
    ["the run that was seen then, on a page opened again", [flow(null, "r1"), steps()], [flow(null), steps()], flow(null, "r1")],
    ["the node, which was removed", [flow("s1"), steps("s1")], [flow(null), steps()], null],
    ["another workflow", [flow(null), steps()], [flow(null, null, "w2"), steps()], null],
    ["the text, edited since", [sql("SELECT 1"), editor("SELECT 1", T1)], [sql("SELECT 2"), editor("SELECT 2", T1)], sql("SELECT 2")],
    ["the text, with another one opened", [sql("SELECT 1"), editor("SELECT 1", T1)], [sql("SELECT 2"), editor("SELECT 2", T2)], null],
    ["the text, brought back word for word", [sql("SELECT 1"), editor("SELECT 1", T1)], [sql("SELECT 1"), editor("SELECT 1", T2)], sql("SELECT 1")],
    ["two texts that no page has marked", [sql("SELECT 1"), undefined], [sql("SELECT 2"), editor("SELECT 2")], null],
    ["the selected statement, still selected", [sql("SELECT 1; SELECT 2", "SELECT 1"), editor("", T1)], [sql("SELECT 1; SELECT 2", "SELECT 1"), editor("", T1)], sql("SELECT 1; SELECT 2", "SELECT 1")],
    ["the selected statement, with another one selected now", [sql("SELECT 1; SELECT 2", "SELECT 1"), editor("", T1)], [sql("SELECT 1; SELECT 2", "SELECT 2"), editor("", T1)], sql("SELECT 1; SELECT 2", "SELECT 1")],
    ["the selected statement, with nothing selected and the text edited around it", [sql("SELECT 1; SELECT 2", "SELECT 1"), editor("", T1)], [sql("SELECT 1; SELECT 3"), editor("", T1)], sql("SELECT 1; SELECT 3", "SELECT 1")],
    ["the selected statement, edited since", [sql("SELECT 1; SELECT 2", "SELECT 1"), editor("", T1)], [sql("SELECT 7; SELECT 2"), editor("", T1)], null],
    ["the whole text, with a statement selected now", [sql("SELECT 1; SELECT 2"), editor("", T1)], [sql("SELECT 1; SELECT 2", "SELECT 2"), editor("", T1)], sql("SELECT 1; SELECT 2")],
    ["no page at all", [map(null), layers()], [undefined, undefined], null],
  ])("%s", (_what, asked, now, context) => { expect(stillAbout(aboutOf(...asked)!, ...now)).toEqual(context); });
  it("is nothing where the page says nothing of itself", () => { expect(aboutOf(undefined, undefined)).toBeUndefined(); });
});

describe("the offer", () => {
  const question: Turn = { role: "user", text: "Why?", runId: "r2" }, reply: Turn = { role: "assistant", text: "", runId: "r2", failure: BROKE, about: aboutOf(map("a"), layers("a")) };
  const before: Turn[] = [{ role: "user", text: "Hello", runId: "r1" }, { role: "assistant", text: "Hi.", runId: "r1" }];
  const rest = { live: emptyTurn(), busy: false, recoveryId: null, waiting: [] as WaitingAction[] };
  const offer = (over: Partial<Parameters<typeof askAgain>[0]>) => askAgain({ turns: [...before, question, reply], ...rest, ...over }, map("b"), layers("a", "b"));
  const waiting = (mapId: string | null) => [{ id: "p", runId: "r9", tool: "publish_map", args: {}, mapId, message: "Publish" }];
  it("takes the question and its failed reply out of what the model is told", () => {
    expect(offer({})).toEqual({ message: "Why?", context: map("a"), rest: before, failed: [question, reply] });
  });
  it.each<[string, Partial<Parameters<typeof askAgain>[0]>]>([
    ["a later reply stands", { turns: [question, reply, ...before] }],
    ["the note was closed", { turns: [question, { ...reply, failure: undefined }] }],
    ["the reply is not one to repeat", { turns: [question, { ...reply, about: undefined }] }],
    ["the question is not known", { turns: [reply] }],
    ["the question is another one's", { turns: [{ ...question, runId: "r1" }, reply] }],
    ["something runs", { busy: true }],
    ["an outcome is still to be read", { recoveryId: "r2" }],
    ["a question is on its way", { live: { ...emptyTurn(), message: "And?" } }],
    ["an action waits on this map", { waiting: waiting("m1") }],
  ])("is not there while %s", (_why, over) => { expect(offer(over)).toBeNull(); });
  it("stands beside what waits on another map, like Send", () => { expect(offer({ waiting: waiting("m2") })).not.toBeNull(); });
});
