import { describe, expect, it } from "vitest";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import type { RunReceipt } from "@/lib/assistant/runs";
import { completedTurns, emptyTurn, goneTurns, historyOf, replyText } from "./assistant-turn-state";
import { replyFailureWords, type PaneFailure } from "./assistant-words";
import { turnEnd } from "./turn-ending";

/** How a reply ended, case by case: who ended it, whether it had changed
 * something, and what the record says of a failure. */
const over = (state: RunReceipt["state"], rest: Partial<RunReceipt> = {}) => ({ state, incomplete: false, ...rest });
const CHANGED = [{ changed: true as const }], NOTHING: { changed?: true }[] = [{}];
const PROVIDER = { code: "assistant_provider", message: "The model provider answered with status 529.", detail: "overloaded_error" };
const KEY = { code: "assistant_auth", message: "Your Anthropic key was rejected." };

describe("how a reply ended", () => {
  it.each([
    ["it came to its end", over("completed"), CHANGED, false, {}],
    ["it came to its end before the Stop did", over("completed"), CHANGED, true, {}],
    ["stopped here", over("interrupted"), NOTHING, true, { note: "You stopped this reply." }],
    ["stopped here after a change", over("interrupted"), CHANGED, true, { note: "You stopped this reply. What it had already done stays." }],
    ["ended somewhere else", over("interrupted"), NOTHING, false, { note: "This reply was interrupted." }],
    ["ended somewhere else after a change", over("interrupted"), CHANGED, false, { note: "This reply was interrupted. What it had already done stays." }],
    ["the provider failed", over("failed", { error: PROVIDER }), CHANGED, false, { failure: PROVIDER }],
    ["the provider failed as the person stopped it", over("failed", { error: PROVIDER }), NOTHING, true, { failure: PROVIDER }],
    ["ended by a changed key", over("interrupted", { error: KEY }), NOTHING, false, { failure: KEY }],
    ["failed without a reason", over("failed"), NOTHING, false, { failure: { code: "internal", message: "" } }],
    ["never started and expired", over("unavailable"), NOTHING, false, { failure: { code: "pane", message: "This request is no longer available. It will not be repeated." } }],
    ["its record was cut short", over("completed", { incomplete: true }), NOTHING, false, { note: "Some text or arguments were omitted from this recovery record." }],
    ["stopped, and its record was cut short", over("interrupted", { incomplete: true }), NOTHING, true, { note: "You stopped this reply. Some text or arguments were omitted from this recovery record." }],
  ])("%s", (_how, receipt, entries, stopped, end) => {
    expect(turnEnd(receipt, entries, stopped)).toEqual(end);
  });
});

describe("the words of a failure", () => {
  const COULD_NOT = "The assistant couldn’t answer.";
  it.each<[string, PaneFailure, { message: string; detail?: string }]>([
    ["the provider", PROVIDER, { message: COULD_NOT, detail: "The model provider answered with status 529.\n\noverloaded_error" }],
    ["the server", { code: "internal", message: ERROR_CATALOGUE.internal }, { message: COULD_NOT, detail: ERROR_CATALOGUE.internal }],
    ["the server, without a word", { code: "internal", message: "" }, { message: COULD_NOT }],
    ["an action whose end is not known", { code: "assistant_action_uncertain", message: ERROR_CATALOGUE.assistant_action_uncertain }, { message: COULD_NOT, detail: ERROR_CATALOGUE.assistant_action_uncertain }],
    ["a rejected key", { ...KEY, detail: "401" }, { message: KEY.message, detail: "401" }],
    ["a key changed meanwhile", { code: "assistant_key_changed", message: ERROR_CATALOGUE.assistant_key_changed }, { message: ERROR_CATALOGUE.assistant_key_changed }],
    ["a question that is too long", { code: "assistant_submission_too_large", message: ERROR_CATALOGUE.assistant_submission_too_large }, { message: "The message and its context are too large to send. Shorten the message." }],
    ["too much of the page", { code: "assistant_context_too_large", message: ERROR_CATALOGUE.assistant_context_too_large }, { message: ERROR_CATALOGUE.assistant_context_too_large }],
    ["a limit of this workspace", { code: "assistant_recovery_limit", message: "" }, { message: "The request stopped before its record could outgrow what can be recovered. Send a shorter request." }],
  ])("%s", (_who, failure, words) => {
    expect(replyFailureWords(failure)).toEqual(words);
  });
});

describe("a finished turn without a word of its own", () => {
  const live = emptyTurn();
  it("is called empty only where nothing explains it", () => {
    const said = (end: Parameters<typeof completedTurns>[4], text = "") => replyText(completedTurns("r", "Hello", { ...live, text }, undefined, end).at(-1)!);
    expect(said({})).toBe("(no reply)");
    expect(said({ note: "You stopped this reply." })).toBe("");
    expect(said({ failure: PROVIDER })).toBe("");
    expect(said({ failure: PROVIDER }, "Half a")).toBe("Half a");
  });
  it("reaches the model with the same explanation, and without what the provider said", () => {
    const history = (end: Parameters<typeof completedTurns>[4], text = "") => historyOf(completedTurns("r", "Hello", { ...live, text }, undefined, end)).at(-1);
    expect(history({})).toEqual({ role: "assistant", text: "(no reply)" });
    expect(history({ note: "You stopped this reply." }, "Half a")).toEqual({ role: "assistant", text: "Half a\n\nYou stopped this reply." });
    expect(history({ failure: PROVIDER })).toEqual({ role: "assistant", text: "The assistant couldn’t answer." });
  });
});

describe("a request the server no longer knows", () => {
  const running = { id: "c1", tool: "update_layer", label: "Updated the layer Parks", status: "running" as const, inputs: [], omitted: false };
  it("keeps what this tab saw of it, and leaves the end of an action open", () => {
    const [question, reply] = goneTurns({ id: "r", message: "Rename it" }, { ...emptyTurn(), text: "I will", actions: [running] }, false);
    expect(question).toMatchObject({ role: "user", text: "Rename it" });
    expect(reply).toMatchObject({ text: "I will", note: "This reply was interrupted.", entries: [{ id: "c1", status: "uncertain" }] });
  });
  it("gives the server's own reason where there was one", () => {
    const reason = { code: "assistant_run_unavailable", message: "Gone." };
    expect(goneTurns({ id: "r", message: "Rename it" }, emptyTurn(), false, reason).at(-1)).toMatchObject({ failure: reason });
    expect(goneTurns({ id: "r", message: "Rename it" }, emptyTurn(), false, reason).at(-1)).not.toHaveProperty("note");
  });
});
