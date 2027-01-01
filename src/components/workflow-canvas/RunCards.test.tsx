import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { RunCards } from "./RunCards";
import type { RunRefusal } from "./use-run-confirm";
import type { RunReadFailure } from "./use-workflow-run";
import { WorkflowDocument } from "./workflow-document";
import { WorkflowStatesProvider } from "./workflow-states";
import { CanvasRecoveryContext } from "./WorkflowRecovery";

/** What went wrong with a run, on the canvas: a start that was refused, a
 * start whose answer was lost, a run that can no longer be read. */

let host: ReturnType<typeof installDomHost>, container: HostElement, root: ReturnType<typeof createRoot>;
const dismiss = vi.fn(), look = vi.fn(async () => true);
beforeEach(() => {
  host = installDomHost(); container = host.document.createElement("div"); host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element); dismiss.mockClear(); look.mockClear();
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); });

async function show(run: { refusal?: Partial<RunRefusal>; failure?: Partial<RunReadFailure> }, document = new WorkflowDocument("w")) {
  const refusal = run.refusal ? { code: "internal", message: "Something went wrong on the server.", retry: null, ...run.refusal } : null;
  const failure = run.failure ? { of: "run" as const, message: "Not allowed.", unanswered: false, retry: () => {}, ...run.failure } : null;
  await act(async () => {
    root.render(<CanvasRecoveryContext.Provider value={{ document, recover: async () => {} }}>
      <WorkflowStatesProvider value={{ whisper: null, failedSave: null, failedRename: null, run: { refusal, dismiss, look, failure } }}><RunCards /></WorkflowStatesProvider>
    </CanvasRecoveryContext.Provider>);
  });
  // The spoken words follow a beat after the card.
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
}
const cards = () => container.querySelectorAll("[data-state-card]").map((card) => card.querySelectorAll("p").map((p) => p.textContent).join(" | "));
const button = (label: string) => container.querySelectorAll("button").find((b) => b.textContent === label || b.getAttribute("aria-label") === label);
const press = (label: string) => act(async () => { button(label)!.click(); await new Promise((resolve) => setTimeout(resolve, 5)); });

it("says that the results are as they were only where the server answered that it failed", async () => {
  await show({ refusal: {} });
  expect(cards()).toEqual(["The run didn’t start | Something went wrong on the server. The results are as they were."]);
  await show({ refusal: { code: "run_in_flight", message: "A run is in flight." } });
  expect(cards()).toEqual(["The run didn’t start | A run is in flight."]);
  await show({ refusal: { code: "unreachable", message: "Couldn't plan the run. Is the server reachable?" } });
  expect(cards()).toEqual(["The run didn’t start | Couldn't plan the run. Is the server reachable?"]);
});

it("keeps the database's own words behind Technical detail", async () => {
  const binder = 'Binder Error: Referenced column "nme" not found in FROM clause!';
  await show({ refusal: { code: "no_step_can_run", message: `No step can run, so nothing started. The first is "near" (SQL step): There is no column called “nme” in what this query reads. ${binder}` } });
  expect(cards()).toEqual(['The run didn’t start | No step can run, so nothing started. The first is "near" (SQL step): There is no column called “nme” in what this query reads.']);
  expect(container.querySelector("details")!.textContent).toBe(`Technical detail${binder}`);
});

it("offers another try only where one can help, and can be closed", async () => {
  await show({ refusal: { code: "run_in_flight" } });
  expect(button("Try again")).toBeUndefined();
  await press("Close");
  expect(dismiss).toHaveBeenCalledOnce();
  const retry = vi.fn();
  await show({ refusal: { retry } });
  await press("Try again");
  expect(retry).toHaveBeenCalledOnce();
});

it("never says of a lost answer that nothing ran, and looks instead of starting", async () => {
  await show({ refusal: { code: "unconfirmed_start", message: "unused" } });
  expect(cards()).toEqual(["Couldn’t confirm that the run started | It may be running. Look again before you start another."]);
  expect(button("Try again")).toBeUndefined();
  await press("Look again");
  expect(look).toHaveBeenCalledOnce();
  expect(cards()).toEqual(["Couldn’t confirm that the run started | No run is going right now. The steps show their last results."]);
  expect(button("Look again")).toBeDefined();
});

it("says of a look that read nothing that the run may still be going, until one has read the runs", async () => {
  await show({ refusal: { code: "unconfirmed_start" }, failure: { of: "list" } });
  const unread = ["Couldn’t confirm that the run started | The runs could not be read, so it may still be running. Look again before you start another."];
  look.mockResolvedValueOnce(false);
  await press("Look again");
  expect(cards()).toEqual(unread);
  look.mockRejectedValueOnce(new Error("cut"));
  await press("Look again");
  expect(cards()).toEqual(unread);
  await press("Look again");
  expect(cards()).toEqual(["Couldn’t confirm that the run started | No run is going right now. The steps show their last results."]);
});

it.each([
  [{ of: "run", message: "Not allowed." }, "Couldn’t read how the run is going | Not allowed."],
  [{ of: "run", message: "Couldn't read the run. Is the server reachable?", unanswered: true }, "Couldn’t read how the run is going | The server did not answer. Check your connection, then try again."],
  [{ of: "cancel", message: "It has ended." }, "Couldn’t cancel the run | It has ended."],
  [{ of: "after", unanswered: true }, "Couldn’t read the results of the run | The server did not answer. Check your connection, then try again."],
  [{ of: "list", message: "Not allowed." }, "Couldn’t read this workflow’s runs | Not allowed."],
] as const)("says what of a run could not be read: %o", async (failure, words) => {
  const retry = vi.fn();
  await show({ failure: { ...failure, retry } });
  expect(cards()).toEqual([words]);
  await press("Try again");
  expect(retry).toHaveBeenCalledOnce();
});

it("shows both when a start is refused and the runs cannot be read, but a lost answer once", async () => {
  await show({ refusal: {}, failure: { of: "run" } });
  expect(cards()).toHaveLength(2);
  await show({ refusal: { code: "unconfirmed_start" }, failure: { of: "list" } });
  expect(cards()).toHaveLength(1);
});

it("points to the newer version instead of repeating the refusal of a halted page", async () => {
  const document = new WorkflowDocument("w"); document.halt();
  await show({ refusal: { code: "save_failed", message: "Couldn't save the change, so nothing started. This item has changed." } }, document);
  expect(cards()).toEqual(["The run didn’t start | There is a newer version of this workflow. Reload it first."]);
  document.halt({ kind: "ended" });
  await show({ refusal: { code: "stale_revision", message: "This item has changed." } }, document);
  expect(cards()).toEqual(["The run didn’t start | You can no longer edit this workflow."]);
});

it("leaves a run asked for in a node's panel to the panel", async () => {
  await show({ refusal: { from: "b" } });
  expect(cards()).toEqual([]);
  await show({ refusal: { code: "unconfirmed_start", from: "b" } });
  expect(cards()).toEqual([]);
  // The panel's look reads the runs, and says there what it could not read.
  await show({ refusal: { code: "unconfirmed_start", from: "b" }, failure: { of: "list" } });
  expect(cards()).toEqual([]);
  await show({ refusal: { code: "internal", from: "b" }, failure: { of: "list" } });
  expect(cards()).toEqual(["Couldn’t read this workflow’s runs | Not allowed."]);
});

it("is read out at once", async () => {
  await show({});
  await show({ refusal: {} });
  expect(container.querySelectorAll('[data-state-news="urgent"]').map((news) => news.textContent)).toContain("The run didn’t start. Something went wrong on the server. The results are as they were.");
});
