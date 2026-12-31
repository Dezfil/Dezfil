import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installDomHost, type HostElement } from "./testing/dom-host";
import { useUnsavedNavigation } from "./use-unsaved-navigation";
import { coverTraversals, endTraversalsWith, traversalTaken, traversalTaker } from "./auth/kept-traversals";
import { ACCOUNT_CHANGED_EVENT } from "./auth/private-state";

/**
 * Unsaved work the server refused leaves Back and Forward to the browser's
 * own question: the page takes the step itself, so the private workspace
 * stands aside rather than ending the document before the person answers.
 */

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
const reload = vi.fn();

function Page({ unsaved }: { unsaved: boolean }) {
  useUnsavedNavigation(unsaved);
  return null;
}

beforeEach(() => {
  reload.mockClear();
  host = installDomHost();
  const location = { href: "https://dezfil.example/maps/m1", reload, assign: vi.fn() };
  Object.assign(host.window, { location });
  vi.stubGlobal("location", location);
  const container: HostElement = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  vi.unstubAllGlobals();
});

it("takes Back and Forward only while work is unsaved, and lets go once the account retires or the page goes", async () => {
  await act(async () => root.render(<Page unsaved={false} />));
  expect(traversalTaken()).toBe(false);
  await act(async () => root.render(<Page unsaved />));
  expect(traversalTaken()).toBe(true);
  // The page still stops the step and reloads, so the browser asks.
  const step = { type: "popstate", stopImmediatePropagation: vi.fn() };
  host.window.dispatchEvent(step);
  expect(step.stopImmediatePropagation).toHaveBeenCalledOnce();
  expect(reload).toHaveBeenCalledOnce();
  // The private workspace, heard before the router, hands it the step it takes: the same stop and reload.
  const handed = { type: "popstate", stopImmediatePropagation: vi.fn() };
  traversalTaker()!(handed as unknown as Event);
  expect(handed.stopImmediatePropagation).toHaveBeenCalledOnce();
  expect(reload).toHaveBeenCalledTimes(2);
  await act(async () => root.render(<Page unsaved={false} />));
  expect(traversalTaken()).toBe(false);
  await act(async () => root.render(<Page unsaved />));
  expect(traversalTaken()).toBe(true);
  host.window.dispatchEvent({ type: ACCOUNT_CHANGED_EVENT });
  expect(traversalTaken()).toBe(false);
  await act(async () => root.render(null));
  expect(traversalTaken()).toBe(false);
});

it("leaves a step that only closes what lies over the page to it, and takes every other", async () => {
  await act(async () => root.render(<Page unsaved />));
  let over = true;
  const close = vi.fn(), letGo = coverTraversals(() => over, close);
  const step = () => ({ type: "popstate", stopImmediatePropagation: vi.fn() });
  const closing = step();
  // The browser's own way to the page, and the private workspace's.
  host.window.dispatchEvent(closing);
  expect(closing.stopImmediatePropagation).not.toHaveBeenCalled();
  traversalTaker()!(step() as unknown as Event);
  expect(close).toHaveBeenCalledOnce();
  expect(reload).not.toHaveBeenCalled();
  over = false;
  host.window.dispatchEvent(step());
  expect(reload).toHaveBeenCalledOnce();
  letGo();
});

it("lets the document end as the private workspace ends it, which brings a page back that stays", async () => {
  const end = vi.fn(), withdraw = endTraversalsWith(end);
  await act(async () => root.render(<Page unsaved />));
  traversalTaker()!({ type: "popstate", stopImmediatePropagation: vi.fn() } as unknown as Event);
  expect([end.mock.calls.length, reload.mock.calls.length]).toEqual([1, 0]);
  withdraw();
});
