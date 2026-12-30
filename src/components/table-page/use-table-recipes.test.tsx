import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { HostEvent, installDomHost } from "../testing/dom-host";
import { useTableRecipes } from "./use-table-recipes";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("asks for the workflows again after a lost answer, less and less often and only while somebody looks", async () => {
  const host = installDomHost();
  vi.useFakeTimers();
  let reachable = true;
  const ask = vi.fn(async () => (reachable ? Response.json({ recipes: [{ id: "r" }] }) : new Response("<html>", { status: 502 })));
  vi.stubGlobal("fetch", ask);
  let read!: ReturnType<typeof useTableRecipes>;
  function Page() { read = useTableRecipes(); return null; }
  const container = host.document.body.appendChild(host.document.createElement("div"));
  const root = createRoot(container as unknown as Element);
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const look = (visibilityState: string) => act(async () => {
    Object.assign(host.document, { visibilityState });
    host.document.dispatchEvent(new HostEvent("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
  });
  await act(async () => root.render(<Page />));
  await pass(0);
  expect(read.recipes).toHaveLength(1);
  await pass(600_000);
  expect(ask).toHaveBeenCalledTimes(1);

  // A run ended, and the server is gone for a moment.
  reachable = false;
  await act(async () => read.reload());
  await pass(0);
  expect(read.recipes).toBeNull();
  // Second by second: what is set meanwhile is only shown between two steps.
  for (let second = 0; second < 120; second += 1) await pass(1_000);
  const tries = ask.mock.calls.length;
  expect(tries).toBeGreaterThan(4);
  expect(tries).toBeLessThan(12);
  await look("hidden");
  await pass(600_000);
  expect(ask).toHaveBeenCalledTimes(tries);
  reachable = true;
  await look("visible");
  expect(read.recipes).toHaveLength(1);
  await pass(600_000);
  expect(ask).toHaveBeenCalledTimes(tries + 1);

  await act(async () => root.unmount());
  host.document.body.removeChild(container);
  host.uninstall();
});
