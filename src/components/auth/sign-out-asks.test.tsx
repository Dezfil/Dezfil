import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { setImmediate } from "node:timers/promises";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Account } from "@/lib/metadata/accounts";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { noteUnsaved } from "../unsaved-note";
import { UserBadge } from "../UserBadge";
import { askBeforeSignOut, watchSaves, watchWork } from "./open-saves";
import { OPEN_WORK_CHANNEL } from "./other-tabs";
import { openPrivateState } from "./private-state";
import { STEP_WAIT_MS } from "./steps-away";

/**
 * Sign out ends the document, so it waits for what the page still saves, and
 * asks where something would be lost, before the session has ended. The
 * server is a fake that notes what it is sent.
 */

vi.mock("next/link", () => ({ default: ({ children }: { children: ReactNode }) => <a>{children}</a> }));
vi.mock("next/navigation", () => ({ usePathname: () => "/maps" }));
const account = { id: "one", name: "Lena Hartmann", isAdmin: false } as Account;

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let container: HostElement;
let sent: string[], replaced: string[];
const letGo: (() => void)[] = [];

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  sent = []; replaced = [];
  openPrivateState("one");
  vi.stubGlobal("fetch", vi.fn(async (url: string) => { sent.push(url); return Response.json({ signedOut: true }); }));
  host = installDomHost();
  Object.assign(host.window, { setTimeout, clearTimeout, location: { origin: "http://instance.test", replace: (to: string) => { replaced.push(to); } } });
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  await act(async () => root.render(<UserBadge account={account} />));
});
afterEach(() => {
  letGo.splice(0).forEach((end) => end());
  act(() => root.unmount());
  host.uninstall();
  vi.useRealTimers(); vi.unstubAllGlobals();
});

const after = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const signOut = async () => {
  await act(async () => { container.querySelector('[aria-label="Sign out"]')!.click(); });
  await after(300);
};
const dialog = () => host.document.querySelector('[role="dialog"]');
const press = async (label: string) => {
  await act(async () => { dialog()!.querySelectorAll("button").find((button) => button.textContent === label)!.click(); });
  await after(0);
};
const saves = (state: { open?: boolean; refused?: boolean }) => {
  const send = vi.fn();
  letGo.push(watchSaves({ send, open: () => !!state.open, refused: () => !!state.refused }));
  return send;
};
const SIGNED_OUT = [["/api/auth/sign-out"], ["http://instance.test/sign-in"]];

it("signs out at once where nothing waits", async () => {
  await signOut();
  expect([sent, replaced]).toEqual(SIGNED_OUT);
  expect(dialog()).toBeNull();
});

it("sends what waits and signs out once it is stored", async () => {
  const state = { open: true }, send = saves(state);
  await signOut();
  expect(send).toHaveBeenCalled();
  await after(1_000);
  expect([sent, dialog()]).toEqual([[], null]);
  state.open = false;
  await after(400);
  expect([sent, replaced]).toEqual(SIGNED_OUT);
});

it("asks while a change is not stored after a while, and ends nothing for who stays", async () => {
  const state = { open: true };
  saves(state);
  await signOut();
  await after(STEP_WAIT_MS);
  expect(sent).toEqual([]);
  expect(dialog()!.textContent).toContain("Sign out without saving?");
  expect(dialog()!.textContent).toContain("Your last change is not saved yet. Signing out drops it.");
  await press("Stay signed in");
  expect([dialog(), sent, replaced]).toEqual([null, [], []]);
  // It is stored by now, and the next press signs out.
  state.open = false;
  await signOut();
  expect([sent, replaced]).toEqual(SIGNED_OUT);
});

it("asks about a change that was refused, and drops it for who means it", async () => {
  saves({ refused: true });
  await signOut();
  expect(dialog()!.textContent).toContain("A change on this page could not be saved. Signing out drops it.");
  await press("Sign out anyway");
  expect([sent, replaced]).toEqual(SIGNED_OUT);
});

it("asks about a text that cannot be saved as it is", async () => {
  const field = host.document.createElement("input");
  field.setAttribute("data-on-leave", ""); field.setAttribute("aria-invalid", "true");
  container.appendChild(field);
  await signOut();
  expect(dialog()!.textContent).toContain("A change on this page could not be saved. Signing out drops it.");
  await press("Stay signed in");
  container.removeChild(field);
  expect(sent).toEqual([]);
});

it("asks about whatever else the page holds", async () => {
  letGo.push(noteUnsaved(() => true));
  await signOut();
  expect(dialog()!.textContent).toContain("Something on this page is not saved. Signing out drops it.");
});

it("asks about a file that is being uploaded", async () => {
  let on = true;
  letGo.push(watchWork(() => on));
  await signOut();
  expect(dialog()!.textContent).toContain("A file is still being uploaded. Signing out stops it.");
  await press("Stay signed in");
  on = false;
  await signOut();
  expect([sent, replaced]).toEqual(SIGNED_OUT);
});

it("lets a page with a question of its own ask it first", async () => {
  let answer = false;
  const ask = vi.fn(async () => answer);
  letGo.push(askBeforeSignOut(() => ask), noteUnsaved(() => true));
  await signOut();
  expect([ask.mock.calls.length, dialog(), sent]).toEqual([1, null, []]);
  answer = true;
  await signOut();
  // Answered once: nothing asks again.
  expect(ask).toHaveBeenCalledTimes(2);
  expect([dialog(), sent, replaced]).toEqual([null, ...SIGNED_OUT]);
});

it("asks where another tab of the browser has work that signing out stops", async () => {
  let busy = true;
  const other = new BroadcastChannel(OPEN_WORK_CHANNEL);
  letGo.push(() => other.close());
  other.onmessage = ({ data }) => { if (data.ask && busy) other.postMessage({ busy: data.ask }); };
  await act(async () => { container.querySelector('[aria-label="Sign out"]')!.click(); });
  // A message between tabs takes its own time, whatever the page's clock says.
  for (let turn = 0; turn < 200 && !dialog(); turn += 1) await act(async () => { await setImmediate(); });
  expect(dialog()!.textContent).toContain("Another tab of this browser has something that is not saved, or a file that is still being uploaded. Signing out ends that too.");
  expect(sent).toEqual([]);
  await press("Stay signed in");
  busy = false;
  await signOut();
  expect([sent, replaced]).toEqual(SIGNED_OUT);
});

it("does not take its own work for another tab's", async () => {
  letGo.push(watchWork(() => true));
  await act(async () => { container.querySelector('[aria-label="Sign out"]')!.click(); });
  for (let turn = 0; turn < 20; turn += 1) await act(async () => { await setImmediate(); });
  await after(300);
  expect(dialog()!.textContent).not.toContain("Another tab");
});
