import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { installDomHost } from "./testing/dom-host";
import { useTransientNotice } from "./use-transient-notice";

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  vi.useRealTimers();
});

it("clears a success after its four seconds, and holds a warning or failure until it is dismissed", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const host = installDomHost();
  Object.assign(host.window, { setTimeout, clearTimeout });
  let notice!: ReturnType<typeof useTransientNotice>;
  function Probe() {
    notice = useTransientNotice();
    return null;
  }
  const root = createRoot(host.document.body as unknown as Element);
  cleanups.push(() => { act(() => root.unmount()); host.uninstall(); });
  await act(async () => root.render(<Probe />));
  const after = async (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });

  await act(async () => notice.show("wells is ready."));
  await after(4000);
  expect([notice.notice, notice.tone]).toEqual([null, "ok"]);

  await act(async () => notice.show("roads.csv could not be imported", "danger"));
  await after(60_000);
  expect([notice.notice, notice.tone]).toEqual(["roads.csv could not be imported", "danger"]);

  await act(async () => notice.show("Skipped 1 member: styles (no geometry)", "warn"));
  await after(60_000);
  expect([notice.notice, notice.tone]).toEqual(["Skipped 1 member: styles (no geometry)", "warn"]);
  await act(async () => notice.show(null));
  expect(notice.notice).toBeNull();

  // One that offers a next step does not go away under the hand.
  const action = { label: "Add to a map", onAct: () => {} };
  await act(async () => notice.show("wells is ready.", "ok", action));
  await after(60_000);
  expect([notice.notice, notice.action]).toEqual(["wells is ready.", action]);
  await act(async () => notice.show("cafes is ready."));
  expect(notice.action).toBeNull();
  await after(4000);
  expect(notice.notice).toBeNull();
});
