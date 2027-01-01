import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { mountForm } from "../testing/field-host";
import { RunConfirmDialog, planRows, type PlanRow } from "./RunConfirmDialog";
import type { PlannedStep, RunPlan } from "./use-workflow-run";
import type { WorkflowStep } from "../workflow-model";

vi.mock("../ui/Dialog", () => ({ Dialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

const row = (label: string, current = false, more: Partial<PlanRow> = {}): PlanRow => ({ id: label, label, dataset: label.toLowerCase(), current, changed: false, stopped: null, ...more });
const said = (rows: PlanRow[]) => {
  const html = renderToStaticMarkup(<RunConfirmDialog plan={{ kind: "wide" } as unknown as RunPlan} from={null} rows={rows} notice={null} busy={false} onConfirm={() => {}} onClose={() => {}} />);
  return { html, head: html.match(/<small>(.*?)<\/small>/)![1].trim() };
};

describe("what a wide run says before it starts", () => {
  it("speaks of one node as one", () => {
    expect(said([row("Buffer")]).head).toBe("1 node runs.");
    expect(said([row("Buffer", true)]).head).toBe("1 node runs. Buffer is up to date and runs again.");
  });

  it("names the order for several, and which of them are up to date", () => {
    expect(said([row("Buffer"), row("Clip")]).head).toBe("2 nodes run in this order.");
    expect(said([row("Buffer", true), row("Clip", true), row("Join")]).head).toBe("3 nodes run in this order. Buffer and Clip are up to date and run again.");
  });

  it("draws the way to each dataset as an icon that a screen reader passes over", () => {
    const { html } = said([row("Buffer")]);
    expect(html.match(/<svg[^>]*aria-hidden="true"/g)).toHaveLength(2);
    expect(html).not.toContain("→");
  });

  it("says which nodes were changed and run with the change", () => {
    expect(said([row("Buffer"), row("Filter rows", false, { changed: true })]).head).toBe("2 nodes run in this order. Filter rows was changed and runs with the change.");
    expect(said([row("Buffer", true), row("Clip", false, { changed: true }), row("Join", false, { changed: true })]).head)
      .toBe("3 nodes run in this order. Clip and Join were changed and run with the change. Buffer is up to date and runs again.");
  });

  it("says which nodes cannot run and why, and counts only the others", () => {
    const rows = [row("Buffer", false, { stopped: "The Buffer needs a &quot;distance&quot; parameter." }), row("Clip", false, { stopped: "It needs buffer, which does not run." }), row("Join")];
    const { html, head } = said(rows);
    expect(head).toBe("1 node runs. Buffer and Clip cannot run.");
    expect(html).toContain("Run 1 node</button>");
    expect(html.match(/data-plan-stopped/g)).toHaveLength(2);
    expect(html).toContain("It needs buffer, which does not run.");
  });
});

describe("a confirmed run that waits for the page's last save", () => {
  const WAITS = "Your last change is not saved yet. The run starts as soon as it is.";
  const show = async (saving: boolean, onClose = () => {}) => {
    const form = mountForm();
    await form.render(<RunConfirmDialog plan={{ kind: "run_all" } as unknown as RunPlan} from={null} rows={[row("Buffer")]} notice={null} busy saving={saving} onConfirm={() => {}} onClose={onClose} />);
    return form;
  };
  const wait = (ms: number) => act(async () => { await new Promise((next) => setTimeout(next, ms)); });

  it("says so once that takes a moment, and can be cancelled all the while", async () => {
    const close = vi.fn(), form = await show(true, close);
    expect(form.one('[role="status"]').textContent).toBe("");
    expect(form.button("Cancel").hasAttribute("disabled")).toBe(false);
    await wait(700);
    expect(form.one('[role="status"]').textContent).toBe(WAITS);
    await form.press(form.button("Cancel"));
    expect(close).toHaveBeenCalledOnce();
    form.unmount();
  });

  it("neither says so nor can be cancelled once it has started", async () => {
    const form = await show(false);
    await wait(700);
    expect(form.one('[role="status"]').textContent).toBe("");
    expect(form.button("Cancel").hasAttribute("disabled")).toBe(true);
    form.unmount();
  });
});

describe("the rows of a plan", () => {
  const step = (id: string, over: Partial<WorkflowStep> = {}) => ({ id, operation: "buffer", parameters: { name: id }, proposedParameters: null, output: { id: `t-${id}`, name: id }, conditions: ["current"], ...over }) as unknown as WorkflowStep;
  const planned = (stepId: string, over: Partial<PlannedStep> = {}): PlannedStep => ({ stepId, runs: true, changed: false, stoppedBy: null, stoppedReason: null, ...over });
  const steps = [step("one"), step("two", { proposedParameters: { name: "two", distance: 5 } }), step("three")];
  const of = (plan: Partial<RunPlan>) => planRows({ kind: "run_all", wide: true, members: ["one", "two", "three"], ...plan }, (id) => steps.find((s) => s.id === id), (s) => s.id.toUpperCase(), { owner: null, reader: null });

  it("never call a changed node up to date, whatever its last run left", () => {
    expect(of({ steps: [planned("one"), planned("two", { changed: true }), planned("three")] })
      .map(({ label, dataset, current, changed, stopped }) => [label, dataset, current, changed, stopped])).toEqual([
      ["ONE", "one", true, false, null], ["TWO", "two", false, true, null], ["THREE", "three", true, false, null]]);
  });

  it("carry the plan's own reason, and name the dataset a node waits for", () => {
    expect(of({ steps: [planned("one", { runs: false, stoppedBy: "held_back", stoppedReason: "Wrong." }), planned("two", { runs: false, changed: true, stoppedBy: "one" }), planned("three")] })
      .map(({ current, changed, stopped }) => [current, changed, stopped])).toEqual([
      [false, false, "Wrong."], [false, false, "It needs one, which does not run."], [true, false, null]]);
  });
});
