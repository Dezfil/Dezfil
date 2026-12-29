import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SaveWatch } from "./save-again";
import { installDomHost } from "./testing/dom-host";
import { SaveStatusChip } from "./ui/SaveStatusChip";
import { useSaveLine } from "./use-save-line";

const guard = vi.hoisted(() => ({ armed: false }));
vi.mock("./use-unsaved-navigation", () => ({ useUnsavedNavigation: (armed: boolean) => { guard.armed = armed; } }));

let saves: SaveWatch, save: ReturnType<SaveWatch["begin"]>, host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>;
function Page() {
  return <SaveStatusChip channels={[useSaveLine(saves).line]} />;
}
beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 0, 5, 14, 32, 10) });
  host = installDomHost(); saves = new SaveWatch();
  const container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  act(() => root.render(<Page />));
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.useRealTimers(); });

const line = () => host.document.querySelector('[data-save-status="waiting"]')!;
const said = () => [line().textContent, line().getAttribute("data-on") !== null];
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

it("says that an edit waits, after a minute since when, and at last that it is stored", async () => {
  expect(line().getAttribute("aria-live")).toBe("polite");
  act(() => { save = saves.begin(); save.waits(Date.now()); });
  expect(said()).toEqual(["Not saved yet. Trying again…", true]);
  await pass(59_999);
  expect(said()[0]).toBe("Not saved yet. Trying again…");
  await pass(1);
  expect(said()).toEqual(["Not saved since 14:32. Trying again…", true]);
  // Amber while it is not saved, and quiet once it is.
  expect(line().getAttribute("data-tone")).toBe("warn");
  act(() => save.end(true));
  expect(said()).toEqual(["Saved", true]);
  expect(line().getAttribute("data-tone")).toBeNull();
  await pass(4_000);
  // The words stay while the line closes on them.
  expect(said()).toEqual(["Saved", false]);
  await pass(1_000);
  expect(said()).toEqual(["", false]);
});

it("says nothing of a save that is answered at once", async () => {
  act(() => { save = saves.begin(); });
  expect(said()).toEqual(["", false]);
  act(() => save.end(true));
  expect(said()).toEqual(["", false]);
});

it("says nothing more once a waiting edit is refused", async () => {
  act(() => { save = saves.begin(); save.waits(Date.now()); });
  act(() => save.end(false));
  await pass(1_000);
  expect(said()).toEqual(["", false]);
});

it("asks before the page is left while an edit waits, or is out for longer than usual", async () => {
  expect(guard.armed).toBe(false);
  act(() => { save = saves.begin(); });
  expect(guard.armed).toBe(false);
  await pass(2_000);
  expect(guard.armed).toBe(true);
  act(() => save.end(true));
  expect(guard.armed).toBe(false);
  act(() => { save = saves.begin(); save.waits(Date.now()); });
  expect(guard.armed).toBe(true);
  act(() => save.end(true));
  expect(guard.armed).toBe(false);
});
