import { afterEach, describe, expect, it, vi } from "vitest";
import { takeTraversals, traversalCovered, traversalTaker } from "../auth/kept-traversals";
import { previewHistory, type PreviewHistory } from "./preview-history";

/**
 * A browser's history as far as a preview touches it. A step is asked for and
 * comes later, as a browser's does; `land` lets it arrive. The private
 * workspace hears it first: a page that takes the step handles it in this
 * document, and any other ends the document.
 */
function browser(...addresses: string[]) {
  let entries = addresses.map((path) => ({ path, state: { __NA: true } as Record<string, unknown> | null }));
  let at = entries.length - 1;
  const steps: number[] = [], heard = new Set<(event: Event) => void>(), ended: string[] = [];
  const win = {
    location: { get pathname() { return entries[at].path; } },
    history: {
      get state() { return entries[at].state; },
      pushState: (state: Record<string, unknown>) => { entries = [...entries.slice(0, at + 1), { path: entries[at].path, state }]; at += 1; },
      back: () => { steps.push(-1); },
    },
    addEventListener: (_: string, fn: (event: Event) => void) => { heard.add(fn); },
    removeEventListener: (_: string, fn: (event: Event) => void) => { heard.delete(fn); },
  };
  const step = () => ({ stopImmediatePropagation: vi.fn() }) as unknown as Event;
  const move = (by: number) => { at += by; };
  const arrive = () => { const take = traversalTaker(); if (take) take(step()); else ended.push(entries[at].path); };
  return {
    win: win as unknown as Window, ended, move, arrive,
    /** A person's own step. */
    go: (by: number) => { move(by); arrive(); },
    /** The step the page asked for arrives. */
    land: () => { const by = steps.shift(); if (by) { move(by); arrive(); } },
    /** The same with nobody but the page itself to hear it. */
    goPlain: (by: number) => { move(by); for (const fn of heard) fn(step()); },
    entries: () => entries.map((e) => `${e.path}${e.state?.dezfilMapPreview ? " preview" : ""}`),
    now: () => at,
    asked: () => steps.length,
  };
}

const stops: (() => void)[] = [];
afterEach(() => { stops.splice(0).forEach((stop) => stop()); });
function preview(b: ReturnType<typeof browser>): PreviewHistory & { shown: boolean[] } {
  const shown: boolean[] = [];
  const history = previewHistory({ mapId: "m", show: (open) => shown.push(open), win: b.win });
  stops.push(history.stop);
  return { ...history, shown };
}

describe("a preview in the browser's history", () => {
  it("has an entry of its own at the map's address, which keeps what the router wrote there", () => {
    const b = browser("/maps", "/maps/m"), p = preview(b);
    p.open();
    expect(b.entries()).toEqual(["/maps", "/maps/m", "/maps/m preview"]);
    expect((b.win.history.state as Record<string, unknown>).__NA).toBe(true);
    expect(p.shown).toEqual([true]);
  });

  it("closes on Back and opens on Forward, and neither ends the document", () => {
    const b = browser("/maps", "/maps/m"), p = preview(b);
    p.open();
    b.go(-1);
    expect(p.shown).toEqual([true, false]);
    b.go(1);
    expect(p.shown).toEqual([true, false, true]);
    expect(b.ended).toEqual([]);
  });

  it("closes at once from the page and takes its entry back", () => {
    const b = browser("/maps", "/maps/m"), p = preview(b);
    p.open();
    p.close();
    expect(p.shown).toEqual([true, false]);
    b.land();
    expect([b.now(), b.ended, p.shown]).toEqual([1, [], [true, false]]);
    // From here Back leaves the map, as before the preview.
    b.go(-1);
    expect(b.ended).toEqual(["/maps"]);
  });

  it("does not leave the map when it is closed from the page just after Back", () => {
    const b = browser("/maps", "/maps/m"), p = preview(b);
    p.open();
    // The step has happened and is not handed out yet: the session is read first.
    b.move(-1);
    p.close();
    expect(b.asked()).toBe(0);
    b.arrive();
    expect([b.now(), p.shown]).toEqual([1, [true, false]]);
  });

  it("stays when it is opened again before the step back has ended", () => {
    const b = browser("/maps", "/maps/m"), p = preview(b);
    p.open(); p.close(); p.open();
    b.land();
    expect(p.shown).toEqual([true, false, true]);
    expect(b.entries()).toEqual(["/maps", "/maps/m", "/maps/m preview"]);
    b.go(-1);
    expect(p.shown.at(-1)).toBe(false);
  });

  it("leaves every step off the map to whoever asks about unsaved work", () => {
    const b = browser("/maps", "/maps/m"), p = preview(b);
    const asks = vi.fn();
    stops.push(takeTraversals(() => true, asks));
    p.open();
    b.go(-2);
    expect(asks).toHaveBeenCalledOnce();
    expect(p.shown).toEqual([true]);
  });

  it("is asked before the page with unsaved work, which would take every step", () => {
    const b = browser("/maps/m");
    const asks = vi.fn();
    stops.push(takeTraversals(() => true, asks));
    const p = preview(b);
    p.open();
    b.move(-1);
    expect(traversalCovered()).toBe(true);
    b.arrive();
    expect([asks.mock.calls.length, p.shown]).toEqual([0, [true, false]]);
    expect(traversalCovered()).toBe(false);
  });

  it("comes back with a page that is reloaded on its entry, and only for its own map", () => {
    const b = browser("/maps/m");
    preview(b).open();
    stops.splice(0).forEach((stop) => stop());
    expect(preview(b).shown).toEqual([true]);
    const other = previewHistory({ mapId: "n", show: () => { throw new Error("another map's preview"); }, win: b.win });
    other.stop();
  });

  it("hears the browser itself where nobody hands the steps out, and nothing once it stops", () => {
    const b = browser("/maps/m"), p = preview(b);
    p.open();
    b.goPlain(-1);
    expect(p.shown).toEqual([true, false]);
    p.stop();
    b.goPlain(1);
    expect(p.shown).toEqual([true, false]);
    expect(traversalTaker()).toBeNull();
  });
});
