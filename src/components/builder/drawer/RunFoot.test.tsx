import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountForm } from "@/components/testing/field-host";
import { OPERATIONS } from "@/lib/operations/catalog";
import { RunFoot, runningWords } from "./RunFoot";
import type { DryRunGate } from "./use-dry-run";

let form: ReturnType<typeof mountForm>;
beforeEach(() => { form = mountForm(); });
afterEach(() => form.unmount());

const preview = { rowCount: 3, geometry: "classified", geometryType: "POLYGON", warnings: [] } as const;
const answered: DryRunGate = { state: "ready", preview: { ...preview, warnings: [] } };
const draw = (running: string | null, over: Partial<Parameters<typeof RunFoot>[0]> = {}) =>
  form.render(<RunFoot waitingFor={null} complete gate={answered} shown={answered.preview} running={running} error={null} onRun={() => {}} {...over} />);
const run = () => form.one("[data-form-run]");

describe("a tool that runs", () => {
  it("is named on its button, with the ring in the button's own ink, and the button is off", async () => {
    await draw(null);
    expect(run().textContent).toBe("Run");
    expect(run().disabled).toBe(false);
    await draw("Buffer");
    expect(run().textContent).toBe("Running Buffer…");
    expect(run().disabled).toBe(true);
    expect(run().getAttribute("aria-busy")).toBe("true");
    expect(form.all("[data-tone]").map((ring) => ring.getAttribute("data-tone"))).toEqual(["current"]);
  });

  it("has every tool's name whole in the hint, however long", async () => {
    for (const { label } of OPERATIONS) {
      await draw(label);
      expect(run().getAttribute("title")).toBe(`Running ${label}…`);
    }
    await draw(null);
    expect(run().getAttribute("title")).toBeNull();
  });

  it("is heard once, in one place, however often the foot is drawn again", async () => {
    await draw(null);
    const places = () => form.all("[data-state-news]").map((place) => place.textContent).filter(Boolean);
    expect(places()).toEqual([]);
    await draw("Buffer");
    await form.settle();
    expect(places()).toEqual([runningWords("Buffer")]);
    await draw("Buffer", { error: null });
    await form.settle();
    expect(places()).toEqual([runningWords("Buffer")]);
    await draw(null);
    await form.settle();
    expect(places()).toEqual([]);
  });

  it("cannot be started twice", async () => {
    const onRun = vi.fn();
    await draw(null, { onRun });
    await form.press(run());
    expect(onRun).toHaveBeenCalledTimes(1);
    await draw("Buffer", { onRun });
    await form.press(run());
    expect(onRun).toHaveBeenCalledTimes(1);
  });
});

describe("the focus after a run", () => {
  it("goes back to Run when the button lost it by being off", async () => {
    await draw(null);
    await form.press(run());
    await draw("Buffer");
    run().blur();
    await draw(null, { error: "It failed." });
    expect(form.document.activeElement).toBe(run());
  });

  it("stays where the person went meanwhile", async () => {
    await form.render(<><input /><RunFoot waitingFor={null} complete gate={answered} shown={null} running={null} error={null} onRun={() => {}} /></>);
    await form.press(run());
    await form.render(<><input /><RunFoot waitingFor={null} complete gate={answered} shown={null} running="Buffer" error={null} onRun={() => {}} /></>);
    form.one("input").focus();
    await form.render(<><input /><RunFoot waitingFor={null} complete gate={answered} shown={null} running={null} error="It failed." onRun={() => {}} /></>);
    expect(form.document.activeElement).toBe(form.one("input"));
  });
});
