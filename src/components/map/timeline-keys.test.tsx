import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { msToBound, timeToMs, type TimeWindowMs } from "@/lib/time";
import { HostEvent, installDomHost, type HostElement } from "../testing/dom-host";
import { TimelineBar } from "./TimelineBar";
import { narrowest, nudged, slid, type Window } from "./timeline-window";

/**
 * The timeline under the arrow keys, over a host that stores the window as
 * the builder does: whole seconds, and an end at the extent's edge open.
 * The extent is one no hundredth of which is a whole second.
 */
const EXTENT: Window = [Date.UTC(2023, 0, 1, 0, 12, 41), Date.UTC(2025, 11, 31, 23, 47, 8)];

let stored: { min: string | null; max: string | null };
let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>, page: HostElement;

function Host() {
  const [window, setWindow] = useState<TimeWindowMs>([null, null]);
  return <TimelineBar title="seen" extent={EXTENT} bins={[1, 2]} window={window} speed={1} onWindow={() => {}}
    onSettle={([lo, hi]) => {
      stored = { min: lo <= EXTENT[0] ? null : msToBound(lo), max: hi >= EXTENT[1] ? null : msToBound(hi) };
      setWindow([stored.min && timeToMs(stored.min), stored.max && timeToMs(stored.max)] as TimeWindowMs);
    }} />;
}
beforeEach(() => {
  vi.useFakeTimers();
  stored = { min: null, max: null };
  host = installDomHost();
  page = host.document.createElement("div");
  host.document.body.appendChild(page);
  root = createRoot(page as unknown as Element);
  act(() => root.render(<Host />));
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  vi.useRealTimers();
});

/** Presses, and the pause after which the window is stored. */
async function press(end: string, key: string, times: number) {
  const handle = page.querySelectorAll("[aria-label]").find((el) => el.getAttribute("aria-label") === end)!;
  for (let i = 0; i < times; i++) {
    act(() => { handle.dispatchEvent(Object.assign(new HostEvent("keydown", { bubbles: true, cancelable: true }), { key })); });
  }
  await act(async () => { await vi.advanceTimersByTimeAsync(600); });
}

describe("the timeline's ends under the arrow keys", () => {
  it("brings the end back to the end of the time, stored as open", async () => {
    await press("Window end", "ArrowLeft", 25);
    expect(stored.max).toMatch(/^2025-04-/);
    await press("Window end", "ArrowRight", 25);
    expect(stored).toEqual({ min: null, max: null });
  });

  it("brings the start back to the start of the time, stored as open", async () => {
    await press("Window start", "ArrowRight", 25);
    expect(stored.min).toMatch(/^2023-10-/);
    await press("Window start", "ArrowLeft", 25);
    expect(stored).toEqual({ min: null, max: null });
  });

  it("brings the end back after a stop at every step", async () => {
    for (let i = 0; i < 7; i++) await press("Window end", "ArrowLeft", 1);
    for (let i = 0; i < 7; i++) await press("Window end", "ArrowRight", 1);
    expect(stored.max).toBeNull();
  });

  it("moves an end by one step anywhere else, and never past the other", () => {
    const step = (EXTENT[1] - EXTENT[0]) / 100;
    const inside: Window = [EXTENT[0] + 10.4 * step, EXTENT[0] + 60.4 * step];
    expect(nudged(inside, "hi", 1, EXTENT)).toEqual([inside[0], inside[1] + step]);
    expect(nudged(inside, "lo", -1, EXTENT)).toEqual([inside[0] - step, inside[1]]);
    // A step and a half off the edge is two presses from it, not one.
    const near: Window = [EXTENT[0], EXTENT[1] - 1.6 * step];
    const once = nudged(near, "hi", 1, EXTENT);
    expect(once[1]).toBeLessThan(EXTENT[1]);
    expect(nudged(once, "hi", 1, EXTENT)[1]).toBe(EXTENT[1]);
    const narrow: Window = [EXTENT[0], EXTENT[0] + narrowest(EXTENT)];
    expect(nudged(narrow, "hi", -1, EXTENT)).toEqual(narrow);
    expect(nudged([EXTENT[1] - narrowest(EXTENT), EXTENT[1]], "lo", 1, EXTENT)).toEqual([EXTENT[1] - narrowest(EXTENT), EXTENT[1]]);
  });
});

describe("the whole window dragged", () => {
  it("lies on the edge it is dragged to, at its width", () => {
    // Widths whose start and width add up to a hair less than the extent's end.
    for (const share of [0.137, 0.2071, 0.31337, 0.77]) {
      const width = (EXTENT[1] - EXTENT[0]) * share;
      const from: Window = [EXTENT[0] + 1234.5, EXTENT[0] + 1234.5 + width];
      const there = slid(from, EXTENT[1] - EXTENT[0], EXTENT);
      expect(there[1]).toBe(EXTENT[1]);
      expect(there[1] - there[0]).toBeCloseTo(width, 0);
      const back = slid(there, EXTENT[0] - EXTENT[1], EXTENT);
      expect(back[0]).toBe(EXTENT[0]);
    }
    expect(slid(EXTENT, 5000, EXTENT)).toEqual(EXTENT);
  });
});
