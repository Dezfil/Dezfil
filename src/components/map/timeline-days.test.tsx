import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TimeWindowMs } from "@/lib/time";
import { HostEvent, installDomHost, type HostElement } from "../testing/dom-host";
import { TimelineBar } from "./TimelineBar";

/**
 * The timeline of a column of plain days, over six of them. Its rows lie at
 * the midnights, so a window that stood between two of them, or that had no
 * width at all, would show none.
 */
const day = (n: number) => Date.UTC(2025, 4, n);
const EXTENT: [number, number] = [day(1), day(6)];

let shown: [number, number][], left: [number, number][];
let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>, page: HostElement;
let frame: ((now: number) => void) | null, clock: number;

function Strip({ first }: { first: TimeWindowMs }) {
  const [window, setWindow] = useState(first);
  return <TimelineBar title="day" days extent={EXTENT} bins={[4, 4]} window={window} speed={1}
    onWindow={(win) => shown.push(win)} onSettle={(win) => { left.push(win); setWindow(win); }} />;
}
const open = (first: TimeWindowMs) => act(() => root.render(<Strip first={first} />));
beforeEach(() => {
  vi.useFakeTimers();
  [shown, left, frame, clock] = [[], [], null, 0];
  host = installDomHost();
  vi.stubGlobal("performance", { now: () => clock });
  vi.stubGlobal("requestAnimationFrame", (next: (now: number) => void) => { frame = next; return 1; });
  vi.stubGlobal("cancelAnimationFrame", () => { frame = null; });
  page = host.document.createElement("div");
  host.document.body.appendChild(page);
  root = createRoot(page as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const part = (name: string) => page.querySelectorAll("[aria-label]").find((el) => el.getAttribute("aria-label") === name)!;
const readout = () => page.querySelectorAll("[data-testid]").find((el) => el.getAttribute("data-testid") === "timeline-window")!.textContent;
const click = (name: string) => act(() => { part(name).dispatchEvent(new HostEvent("click", { bubbles: true, cancelable: true })); });
/** Lets the strip play for a time, frame by frame. */
const plays = (ms: number) => act(() => { for (let gone = 0; gone < ms; gone += 100) { clock += 100; frame?.(clock); } });
async function press(end: string, key: string, times = 1) {
  for (let i = 0; i < times; i++) act(() => { part(end).dispatchEvent(Object.assign(new HostEvent("keydown", { bubbles: true, cancelable: true }), { key })); });
  await act(async () => { await vi.advanceTimersByTimeAsync(600); });
}

describe("the timeline of a column of days", () => {
  it("plays a window of one day from day to day, each for as long, and starts again after the last", async () => {
    await open([day(2), day(2)]);
    await click("Play");
    await plays(30_000);
    expect(shown.slice(0, 6)).toEqual([3, 4, 5, 6, 1, 2].map((n) => [day(n), day(n)]));
    await click("Pause");
    expect(left).toEqual([shown.at(-1)]);
  });

  it("plays a window of three days at its length", async () => {
    await open([day(1), day(3)]);
    await click("Play");
    await plays(21_000);
    expect(shown.slice(0, 4)).toEqual([[2, 4], [3, 5], [4, 6], [1, 3]].map(([from, to]) => [day(from), day(to)]));
  });

  it("starts with a day where the window is all of the time", async () => {
    await open([null, null]);
    await click("Play");
    await plays(6_000);
    expect(shown.slice(0, 2)).toEqual([[day(1), day(1)], [day(2), day(2)]]);
  });

  it("names days, and one day once", async () => {
    await open([day(2), day(2)]);
    expect(readout()).toBe("2 May 2025");
    expect(page.textContent).not.toContain("00:00");
    await press("Window end", "ArrowRight");
    expect(readout()).toBe("2 May 2025 – 3 May 2025");
    expect([part("Window start"), part("Window end")].map((end) => end.getAttribute("aria-valuetext"))).toEqual(["2 May 2025", "3 May 2025"]);
  });

  it("takes a window that was left between two midnights for the day it lies in", async () => {
    await open([day(2) + 38_160_000, day(2) + 38_160_000]);
    expect(readout()).toBe("2 May 2025");
  });

  it("moves an end by days, and keeps one day at least", async () => {
    await open([day(2), day(4)]);
    await press("Window end", "ArrowLeft");
    expect(left.at(-1)).toEqual([day(2), day(3)]);
    await press("Window end", "ArrowLeft", 5);
    expect(left.at(-1)).toEqual([day(2), day(2)]);
    await press("Window start", "ArrowRight", 5);
    expect(left.at(-1)).toEqual([day(2), day(2)]);
    await press("Window start", "ArrowLeft", 5);
    await press("Window end", "ArrowRight", 9);
    expect(left.at(-1)).toEqual(EXTENT);
  });
});
