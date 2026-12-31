import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BuilderStageControls } from "../builder/BuilderStageControls";
import { SaveWatch } from "../save-again";
import { installDomHost } from "../testing/dom-host";
import { SAVE_STATUS_EXIT_MS } from "../ui/SaveStatusChip";
import { CanvasSaveStatus } from "../workflow-canvas/CanvasSaveStatus";
import { StepSaid } from "./step-line";
import type { StepWords } from "./steps-away";

/** What a Back or Forward that waits says, in the chip of a page that has one. */

// Geometry is a browser concern.
vi.mock("../builder/draw/DrawOverlay", () => ({ DrawOverlay: () => null }));
vi.mock("../builder/draw/DrawDock", () => ({ DrawDock: () => null }));
vi.mock("../builder/draw/DrawPill", () => ({ DrawPill: () => null }));

const map = (
  <BuilderStageControls cameraRef={{ current: null }} bearing={0} pitch={0} onFitAll={() => {}} mapFull={false} onMapFull={() => {}}
    drawCamera={null} draw={{ mode: { open: false, tool: null, selected: null }, session: { waiting: [] }, selectedRing: null } as unknown as Parameters<typeof BuilderStageControls>[0]["draw"]}
    saving saves={new SaveWatch()} notice={null} />
);

let host: ReturnType<typeof installDomHost>;
let render: (page: ReactNode, step: StepWords) => void;
let end: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  host = installDomHost();
  Object.assign(host.window, { setTimeout, clearTimeout, matchMedia: () => ({ matches: true }) });
  const container = host.document.createElement("div"); host.document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  render = (page, step) => act(() => root.render(<StepSaid.Provider value={step}>{page}</StepSaid.Provider>));
  end = () => { act(() => root.unmount()); host.uninstall(); };
});
afterEach(() => { end(); vi.useRealTimers(); });

const line = (key: string) => host.document.querySelector(`[data-save-status="${key}"]`)!;
const on = (key: string) => line(key).getAttribute("data-on") === "true";

it("a map says it in its chip, in place of its own Saving…", () => {
  render(map, null);
  expect(on("saving")).toBe(true);
  expect(on("step")).toBe(false);
  render(map, "saving");
  expect(on("saving")).toBe(false);
  expect([on("step"), line("step").textContent, line("step").getAttribute("data-tone")]).toEqual([true, "Saving your change…", null]);
  render(map, "unsaved");
  expect([on("step"), line("step").textContent, line("step").getAttribute("data-tone")])
    .toEqual([true, "Your change is not saved yet. Go back again to leave without it.", "warn"]);
});

it("a workflow says it in its chip too", () => {
  render(<CanvasSaveStatus />, "unsaved");
  expect([on("step"), line("step").textContent]).toEqual([true, "Your change is not saved yet. Go back again to leave without it."]);
});

it("the words stay until the chip has closed on them, and are read out once", () => {
  render(map, "unsaved");
  // The page's own line is the one a screen reader hears.
  expect(line("step").getAttribute("aria-live")).toBeNull();
  render(map, null);
  expect([on("step"), line("step").textContent]).toEqual([false, "Your change is not saved yet. Go back again to leave without it."]);
  act(() => { vi.advanceTimersByTime(SAVE_STATUS_EXIT_MS); });
  expect(line("step").textContent).toBe("");
});
