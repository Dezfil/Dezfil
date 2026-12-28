import { act } from "react";
import { vi } from "vitest";
import { HostEvent, type HostElement } from "@/components/testing/dom-host";

/**
 * The host lays nothing out, so this does, for the conversation in a pane: a
 * turn is 100 high, a card that waits as high as told, the limit message 60 and
 * each of its rows 100 more, any other line under them 40. `room` is the height
 * of the conversation's box.
 */
export function layOut(pane: HostElement, high: { room: number; card?: number }) {
  const proto = Object.getPrototypeOf(pane) as object, before = Object.getOwnPropertyDescriptors(proto), sizes = new Set<() => void>();
  const box = () => pane.querySelector("[data-transcript]"), note = () => pane.querySelector("[data-limit-note]"), card = () => pane.querySelector("[data-card-place]");
  const turns = () => (box()?.querySelectorAll("[data-turn]").length ?? 0) * 100, cardHigh = () => (card() ? high.card ?? 0 : 0);
  const under = () => (box()?.children ?? []).reduce((sum, part) => sum + (part.hasAttribute("data-turn") ? 0
    : part.hasAttribute("data-limit-note") ? 60 + part.querySelectorAll("[data-waiting-row]").length * 100 : 40), 0);
  const end = () => Math.max(0, turns() + cardHigh() + under() - high.room);
  /** Each conversation starts at its top. */
  const at = new WeakMap<object, number>();
  const shown = () => Math.min(at.get(box()!) ?? 0, end());
  const scrollTo = ({ top }: { top: number }) => { at.set(box()!, Math.max(0, Math.min(top, end()))); box()!.dispatchEvent(new HostEvent("scroll")); };
  const topOf = { card: () => turns() - shown(), note: () => turns() + cardHigh() - shown() };
  Object.defineProperties(proto, {
    clientHeight: { configurable: true, get: () => high.room }, scrollHeight: { configurable: true, get: () => end() + high.room },
    scrollTop: { configurable: true, get: shown }, scrollTo: { configurable: true, writable: true, value: scrollTo },
    getBoundingClientRect: { configurable: true, writable: true, value(this: unknown) { return { top: this === card() ? topOf.card() : this === note() ? topOf.note() : 0 }; } },
  });
  vi.stubGlobal("ResizeObserver", class {
    constructor(private readonly told: () => void) {}
    observe() { sizes.add(this.told); }
    disconnect() { sizes.delete(this.told); }
  });
  return {
    /** What shows first of the conversation, and where its end begins. */
    shown, end, topOf,
    scrollBy: (by: number) => scrollTo({ top: shown() + by }),
    resize: (room: number) => act(async () => { high.room = room; for (const told of sizes) told(); }),
    undo: () => { for (const name of ["clientHeight", "scrollHeight", "scrollTop", "scrollTo", "getBoundingClientRect"]) { if (before[name]) Object.defineProperty(proto, name, before[name]); else delete (proto as Record<string, unknown>)[name]; } },
  };
}
