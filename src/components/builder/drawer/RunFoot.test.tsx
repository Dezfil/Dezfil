import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountForm } from "@/components/testing/field-host";
import { OPERATIONS } from "@/lib/operations/catalog";
import { RunFoot, runningWords } from "./RunFoot";
import type { RunFailure } from "./use-author-step";
import type { DryRunGate, DryRunPreview } from "./use-dry-run";

let form: ReturnType<typeof mountForm>;
beforeEach(() => { form = mountForm(); });
afterEach(() => form.unmount());

const WARNING = "Measurements may be off. “stations” came without a coordinate system, so WGS 84 was assumed.";
const preview: DryRunPreview = { rowCount: 4, shapeCount: 3, shapeType: "POLYGON", counts: "counted", geometry: "classified", geometryType: "POLYGON", warnings: [WARNING] };
const answered = { state: "ready", preview } satisfies DryRunGate;
const FORM = Symbol("this form");
const failed: RunFailure = { tool: "Buffer", form: FORM, end: { kind: "failed", detail: "An unexpected server error occurred." } };
const draw = (running: string | null, over: Partial<Parameters<typeof RunFoot>[0]> = {}) =>
  form.render(<RunFoot waitingFor={null} complete gate={answered} shown={answered.preview} running={running} failure={null} form={FORM} onRun={() => {}} {...over} />);
const run = () => form.one("[data-form-run]");

describe("what the check before Run found", () => {
  it("is one sentence with its numbers in bold, and the server's warning beside it", async () => {
    await draw(null);
    expect(form.one("[data-dry-run]").textContent).toBe("Makes 3 polygons and 1 row without a shape");
    expect(form.all("strong").map((number) => number.textContent)).toEqual(["3 polygons", "1 row"]);
    expect(form.one("[data-dry-warning]").textContent).toBe(WARNING);
  });

  it("goes along with the run, so that the result can say the warning again", async () => {
    const onRun = vi.fn();
    await draw(null, { onRun });
    await form.press(run());
    expect(onRun).toHaveBeenCalledWith([WARNING]);
  });
});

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
    await draw("Buffer", { failure: null });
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
    await draw(null, { failure: failed });
    expect(form.document.activeElement).toBe(run());
  });

  it("stays where the person went meanwhile", async () => {
    await form.render(<><input /><RunFoot waitingFor={null} complete gate={answered} shown={null} running={null} failure={null} form={FORM} onRun={() => {}} /></>);
    await form.press(run());
    await form.render(<><input /><RunFoot waitingFor={null} complete gate={answered} shown={null} running="Buffer" failure={null} form={FORM} onRun={() => {}} /></>);
    form.one("input").focus();
    await form.render(<><input /><RunFoot waitingFor={null} complete gate={answered} shown={null} running={null} failure={failed} form={FORM} onRun={() => {}} /></>);
    expect(form.document.activeElement).toBe(form.one("input"));
  });
});

describe("what is said of a run that failed", () => {
  const note = () => form.one("[data-form-error]");

  it("stands by the button and interrupts, with the server's words closed behind it", async () => {
    await draw(null, { failure: failed });
    expect(note().getAttribute("role")).toBe("alert");
    expect(note().textContent).toBe("Buffer didn’t finish. Your settings are kept, so you can run it again.Technical detailAn unexpected server error occurred.");
    expect(form.one("details").hasAttribute("open")).toBe(false);
    expect(run().disabled).toBe(false);
  });

  it("speaks of no settings in the form of another tool", async () => {
    await draw(null, { failure: { ...failed, form: Symbol("an earlier form") } });
    expect(note().textContent).toContain("Buffer didn’t finish.");
    expect(note().textContent).not.toContain("settings");
  });

  it("is the server's sentence alone where that says what to do", async () => {
    await draw(null, { failure: { ...failed, end: { kind: "refused", words: "A table named “a” already exists." } } });
    expect(note().textContent).toBe("A table named “a” already exists.");
  });
});
