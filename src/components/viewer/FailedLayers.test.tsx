import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomHost } from "../testing/dom-host";
import { FailedLayers } from "./FailedLayers";
import type { LayerTrouble } from "./layer-trouble";

/** The card itself: its button while a try is under way, and where the focus
 * goes when the card or the button leaves. */

const entry = (title: string, tone: "grey" | "red" = "red") => ({ ids: [title], tone, title, text: "Why." });
const again: LayerTrouble = { entries: [entry("Racks didn’t load")], again: true, aloud: "" };
const settled: LayerTrouble = { entries: [entry("Racks isn’t shown", "grey"), { ...entry("Roads isn’t shown", "grey"), text: "Why else." }], again: false, aloud: "" };

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
const onTry = vi.fn(), onLeft = vi.fn();
beforeEach(() => {
  host = installDomHost();
  root = createRoot(host.document.body.appendChild(host.document.createElement("div")) as unknown as Element);
  onTry.mockClear(); onLeft.mockClear();
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); });
const show = (trouble: LayerTrouble | null, trying = false) => act(() => root.render(<FailedLayers trouble={trouble} trying={trying} onTry={onTry} onLeft={onLeft} />));
const button = () => host.document.querySelector("[data-layer-retry]");

describe("the card on missing layers", () => {
  it("has an entry for each reason in its tone, and no button where none can help", () => {
    show(settled);
    const entries = host.document.querySelectorAll("[data-layer-failed]");
    expect(entries.map((el) => [el.textContent, el.getAttribute("data-tone")])).toEqual([["Racks isn’t shownWhy.", "grey"], ["Roads isn’t shownWhy else.", "grey"]]);
    expect(button()).toBeNull();
    show(null);
    expect(host.document.body.textContent).toBe("");
  });

  it("says that it tries again, and keeps the focus on its button meanwhile", () => {
    show(again);
    expect([button()!.textContent, button()!.getAttribute("aria-busy")]).toEqual(["Try again", null]);
    button()!.focus();
    act(() => button()!.click());
    expect(onTry).toHaveBeenCalledTimes(1);
    show(again, true);
    expect([button()!.textContent, button()!.getAttribute("aria-busy"), button()!.getAttribute("aria-disabled"), button()!.disabled]).toEqual(["Trying again…", "true", "true", false]);
    expect(host.document.activeElement).toBe(button());
    expect(onLeft).not.toHaveBeenCalled();
  });

  it.each([["the card goes", null], ["another try can help no more", settled]])("hands the focus on once %s", (_, next) => {
    show(again);
    button()!.focus();
    show(next);
    expect(onLeft).toHaveBeenCalledTimes(1);
  });

  it("takes the focus from nobody when it goes", () => {
    show(again);
    host.document.body.focus();
    show(null);
    expect(onLeft).not.toHaveBeenCalled();
  });

  it("can be scrolled by the keyboard once the window has become too low for it, and is no stop before and after", () => {
    const looks = new Set<() => void>();
    vi.stubGlobal("ResizeObserver", class { constructor(private readonly look: () => void) {} observe() { looks.add(this.look); } disconnect() { looks.delete(this.look); } });
    try {
      show(settled);
      const card = host.document.querySelector("[data-layer-trouble]")!;
      const room = (height: number) => { Object.defineProperty(card, "scrollHeight", { configurable: true, value: 120 }); Object.defineProperty(card, "clientHeight", { configurable: true, value: height }); act(() => looks.forEach((look) => look())); return card.getAttribute("tabindex"); };
      expect([room(120), room(60), room(120)]).toEqual([null, "0", null]);
      show(null);
      expect(looks.size).toBe(0);
    } finally { vi.unstubAllGlobals(); }
  });
});
