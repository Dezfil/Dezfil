import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FitPadding } from "@/lib/fit-camera";
import { HostElement, HostEvent, installDomHost } from "../../testing/dom-host";
import type { ViewerParts } from "../viewer-parts";
import { SmallLayout } from "./SmallLayout";
import { SmallName } from "./SmallName";

/**
 * The small layout measures its parts as it mounts, and writes what follows
 * on the page's root. Both mount together, so a reference to the page would
 * still be empty at that moment.
 */

const PARTS: ViewerParts = {
  name: "Tea estates", preparing: false, troubles: null, controls: null, buttons: 7, rail: null, notices: null,
  timeline: "the strip", legendLayers: [], legendCorner: "bottom-left", credit: "the credit",
};

function Page({ bare = false, onCovered }: { bare?: boolean; onCovered: (covered: FitPadding | null) => void }) {
  return (
    <div data-viewer-small="foot">
      {!bare && <SmallLayout {...PARTS} shape="foot" onCovered={onCovered} />}
    </div>
  );
}

// The host has no layout of its own: every part is as large as this.
const box = { left: 0, top: 0, right: 200, bottom: 56, width: 200, height: 56 };
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  Object.assign(HostElement.prototype, { getBoundingClientRect: () => box, offsetHeight: 20 });
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const name of ["getBoundingClientRect", "offsetHeight"]) Reflect.deleteProperty(HostElement.prototype, name);
});

describe("the small layout", () => {
  it("is laid out in the same commit as its page, and leaves nothing behind", async () => {
    const host = installDomHost();
    const body = host.document.createElement("div");
    host.document.body.appendChild(body);
    const root = createRoot(body as unknown as Element);
    const told: (FitPadding | null)[] = [];
    try {
      await act(async () => root.render(<Page onCovered={(covered) => told.push(covered)} />));
      const page = host.document.querySelectorAll("[data-viewer-small]")[0];
      const written = () => Object.keys(page.style).filter((name) => name.startsWith("--viewer-")).sort();
      expect(told[0], "what the parts cover").toMatchObject({ top: 56 });
      expect(written()).toEqual(["--viewer-button-rows", "--viewer-card-height", "--viewer-name-bottom"]);
      await act(async () => root.render(<Page bare onCovered={(covered) => told.push(covered)} />));
      expect(told.at(-1)).toBeNull();
      expect(written()).toEqual([]);
    } finally {
      act(() => root.unmount());
      host.uninstall();
    }
  });
});

it("puts the notes under the buttons where no word fits beside them, no lower than the credit", async () => {
  const host = installDomHost();
  const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom, width: right - left, height: bottom - top });
  const places: Record<string, ReturnType<typeof rect>> = { "data-viewer-small": rect(0, 0, 400, 300), "data-viewer-controls": rect(12, 66, 306, 110) };
  Object.assign(HostElement.prototype, { getBoundingClientRect(this: HostElement) { return Object.entries(places).find(([name]) => this.getAttribute(name) !== null)?.[1] ?? box; } });
  const body = host.document.createElement("div");
  host.document.body.appendChild(body);
  const root = createRoot(body as unknown as Element);
  const notes = () => { const el = host.document.querySelector("[data-viewer-notes]")!; return [el.parentElement!.getAttribute("data-notes-under"), String(el.style.maxHeight ?? "")]; };
  try {
    await act(async () => root.render(<Page onCovered={() => {}} />));
    const [under, height] = notes();
    expect(under).toBe("true");
    expect(parseInt(height ?? "")).toBeGreaterThan(36);
    places["data-viewer-controls"] = rect(12, 66, 56, 260);
    await act(async () => root.render(<Page bare onCovered={() => {}} />));
    await act(async () => root.render(<Page onCovered={() => {}} />));
    expect(notes()).toEqual([null, ""]);
  } finally {
    act(() => root.unmount());
    host.uninstall();
  }
});

it("closes an open name on Escape and keeps that press to itself, so a preview around it stays", async () => {
  const host = installDomHost();
  Object.assign(HostElement.prototype, { scrollHeight: 80, clientHeight: 40 });
  const page = host.document.createElement("div");
  host.document.body.appendChild(page);
  const root = createRoot(page as unknown as Element);
  const press = async () => {
    const event = Object.assign(new HostEvent("keydown", { bubbles: true, cancelable: true }), { key: "Escape" });
    await act(async () => { host.document.dispatchEvent(event); });
    return event.defaultPrevented;
  };
  try {
    await act(async () => root.render(<SmallName name="A long name of a map that two lines do not hold" />));
    const button = page.querySelector("button")!;
    await act(async () => button.click());
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(await press()).toBe(true);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(await press()).toBe(false);
  } finally {
    act(() => root.unmount());
    host.uninstall();
    for (const name of ["scrollHeight", "clientHeight"]) Reflect.deleteProperty(HostElement.prototype, name);
  }
});
