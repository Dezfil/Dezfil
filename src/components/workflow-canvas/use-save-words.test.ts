import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("react", async (original) => ({ ...await original<object>(), ...(await import("./hook-harness")).hookReact }));
import { DocumentSequence } from "../document-sequence";
import { HookHarness } from "./hook-harness";
import type { SaveState } from "./use-layout-saves";
import { useSaveWords } from "./use-save-words";

/** The saves' words: one passing line, and a failure per owner that only the
 * same owner's next save ends. */

const failed = (retry: () => void = () => {}): SaveState => ({ kind: "failed", message: "offline", retry });
let document: DocumentSequence, h: HookHarness<ReturnType<typeof useSaveWords>>;
const now = () => { h.render(); return h.value; };
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal("window", { setTimeout, clearTimeout });
  document = new DocumentSequence("w"); h = new HookHarness(() => useSaveWords(document));
});
afterEach(() => { h.unmount(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("the passing line", () => {
  it("says Saving…, then Saved for a moment", () => {
    h.value.onLayout({ kind: "saving" });
    expect(now().whisper).toEqual({ owner: "layout", text: "Saving…", saving: true });
    h.value.onLayout({ kind: "saved" });
    expect(now().whisper).toEqual({ owner: "layout", text: "Saved" });
    vi.advanceTimersByTime(1400);
    expect(now().whisper).toBeNull();
  });

  it("does not let an earlier Saved's end take a later word", () => {
    h.value.onLayout({ kind: "saved" });
    vi.advanceTimersByTime(1000);
    h.value.onLayout({ kind: "saving" });
    vi.advanceTimersByTime(1000);
    expect(now().whisper?.text).toBe("Saving…");
  });
});

describe("a failed save", () => {
  it("stands until its own owner's next save is stored", () => {
    h.value.onLayout(failed());
    h.value.onRecipe({ kind: "saving" }); h.value.onRecipe({ kind: "saved" });
    expect(now().failed).not.toBeNull();
    expect(now().whisper?.text).toBe("Saved");
    h.value.onLayout({ kind: "saving" });
    expect(now().failed).not.toBeNull();
    h.value.onLayout({ kind: "saved" });
    expect(now().failed).toBeNull();
  });

  it("stands for a step that is still not stored when another one is", () => {
    const retry = vi.fn(), standing = failed(retry) as Extract<SaveState, { kind: "failed" }>;
    h.value.holdDrafts({ failure: () => standing, retries: () => [retry] });
    h.value.onRecipe({ kind: "saved" });
    expect(now().whisper).toBeNull();
    now().failed!.retry!();
    expect(retry).toHaveBeenCalledOnce();
  });

  it("sends everything that failed on one press, and says so until all is answered", async () => {
    const layout = vi.fn(), older = vi.fn(); let answer!: () => void;
    const newest = vi.fn(() => { void document.enqueue(() => new Promise<void>((resolve) => { answer = resolve; })); });
    h.value.holdDrafts({ failure: () => failed(newest) as never, retries: () => [older, newest] });
    h.value.onLayout(failed(layout)); h.value.onRecipe(failed(newest));
    now().failed!.retry!();
    for (const sent of [layout, older, newest]) expect(sent).toHaveBeenCalledOnce();
    expect(now().failed!.trying).toBe(true);
    answer(); await vi.advanceTimersByTimeAsync(0);
    expect(now().failed!.trying).toBe(false);
  });

  it("is not trying where the canvas sent nothing", () => {
    h.value.onLayout(failed());
    now().failed!.retry!();
    expect(now().failed!.trying).toBe(false);
  });

  it("gives way to the refusal's own card", () => {
    h.value.onLayout(failed());
    h.value.onLayout({ kind: "stale" });
    expect(now().failed).toBeNull();
    expect(now().whisper).toBeNull();
  });
});
