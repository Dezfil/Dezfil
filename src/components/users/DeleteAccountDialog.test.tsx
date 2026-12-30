import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HostEvent, installDomHost, type HostElement } from "../testing/dom-host";
import type { DeletionPreview } from "@/lib/auth/account-deletion-preview";
import { DeleteAccountDialog } from "./DeleteAccountDialog";
let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>;
let value: DeletionPreview, calls: string[], refusal: string | null, external: boolean;
let person: Parameters<typeof DeleteAccountDialog>[0]["account"];
const done = vi.fn(), refused = vi.fn();
beforeEach(() => {
  host = installDomHost(); const container = host.document.createElement("div"); host.document.body.appendChild(container); root = createRoot(container as unknown as Element);
  calls = []; refusal = null; done.mockReset(); refused.mockReset();
  person = { id: "target", name: "Cy Marsh", status: "deactivated", lastSignInAt: "2026-12-01T10:00:00Z" }; external = false;
  value = { account: { id: "target", name: "Cy Marsh", email: "cy@example.test" }, invited: false,
    totals: { maps: 2, datasets: 3, workflows: 1, projects: 1, connections: 0, publishedLinks: 1 }, people: 2, you: true, confirmation: "a".repeat(64) };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${url}`);
    if (init?.method === "DELETE") {
      expect(JSON.parse(init.body as string)).toEqual({ confirm: true, confirmation: value.confirmation, ...(value.invited ? {} : { email: value.account.email }) });
      return refusal ? Response.json({ error: { code: refusal, message: "Review a fresh deletion preview." } }, { status: 409 }) : Response.json({ id: "deletion", state: "pending" }, { status: 202 });
    }
    return Response.json(value);
  }));
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); });
function invitation(status: "invited" | "deactivated" = "invited") {
  person = { ...person, status, lastSignInAt: null }; value.invited = true;
  value.totals = { maps: 0, datasets: 0, workflows: 0, projects: 0, connections: 0, publishedLinks: 0 }; value.people = 0; value.you = false;
}
function Harness() {
  const [open, setOpen] = useState(false);
  return <><button onClick={() => setOpen(true)}>Opener</button>{open && <DeleteAccountDialog account={person} external={external}
    onClose={() => setOpen(false)} onDone={done} onRefused={refused} />}</>;
}
const q = (selector: string) => host.document.querySelector(selector);
const button = (label: string) => host.document.querySelectorAll("button").find(b => b.textContent === label)!;
const click = (label: string) => act(async () => { button(label).click(); });
async function open() { await act(async () => root.render(<Harness />)); button("Opener").focus(); await click("Opener"); }
async function type(text: string) {
  const input = q('input[aria-label="The account\'s email"]')!;
  const key = Object.keys(input).find(key => key.startsWith("__reactProps$"))!;
  await act(async () => (input as unknown as Record<string, { onChange: (e: unknown) => void }>)[key].onChange({ target: { value: text } }));
}
function key(key: string, shiftKey = false) {
  return act(async () => host.document.dispatchEvent(Object.assign(new HostEvent("keydown", { bubbles: true, cancelable: true }), { key, shiftKey })));
}
it("uses counts and consequence copy only and arms on the exact email", async () => {
  await open(); const text = q('[role="dialog"]')!.textContent;
  for (const copy of ["2 maps", "3 datasets", "1 workflow", "1 project", "1 published link", "Everything the account owns is deleted with it. This cannot be undone.", "You and 1 other person lose access to shared work.", "1 published link stops working.", "To keep this person’s work for the team, leave the account deactivated."]) expect(text).toContain(copy);
  expect(text).not.toContain("0 connections"); expect(text).not.toMatch(/private project|roster|receiver|—/i);
  expect(button("Delete account").disabled).toBe(true);
  for (const email of ["CY@example.test", "cy@example.test ", ""]) { await type(email); expect(button("Delete account").disabled).toBe(true); }
  await type(value.account.email); expect(button("Delete account").disabled).toBe(false);
  expect(button("Delete account").getAttribute("data-variant")).toBe("danger");
  await click("Delete account"); expect(done).toHaveBeenCalledExactlyOnceWith({ id: "deletion", state: "pending" });
});
it("omits totals, people and the keep-work line for an empty ever-active account", async () => {
  value.totals = { maps: 0, datasets: 0, workflows: 0, projects: 0, connections: 0, publishedLinks: 0 }; value.people = 0; value.you = false;
  await open(); const text = q('[role="dialog"]')!.textContent;
  expect(text).toContain("The account owns nothing, so only the account itself goes. This cannot be undone.");
  expect(q('[data-deletion-totals]')).toBeNull(); expect(text).not.toContain("access"); expect(text).not.toContain("published"); expect(text).not.toContain("leave the account deactivated");
  expect(button("Delete account").disabled).toBe(true);
});
it("removes a never-used invitation with one sentence and no typed email", async () => {
  invitation(); await open(); const dialog = q('[role="dialog"]')!;
  expect(dialog.getAttribute("aria-label")).toBe("Delete invitation");
  expect(dialog.textContent).toBe("Delete Cy Marsh’s invitation?Their sign-in link stops working. Nothing else is lost.CancelDelete invitation");
  expect(q("input")).toBeNull(); expect(q('[data-deletion-totals]')).toBeNull();
  expect(button("Delete invitation").disabled).toBe(false); await click("Delete invitation"); expect(done).toHaveBeenCalledOnce();
});
it("speaks of no link for an invitation to an instance with a sign-in service", async () => {
  invitation(); external = true; await open();
  expect(q('[role="dialog"]')!.textContent).toContain("They can no longer sign in with this invitation. Nothing else is lost.");
  expect(q('[role="dialog"]')!.textContent).not.toContain("link");
});
it.each([["invited", "Cancel", "deactivate the account instead."], ["deactivated", "Keep deactivated", "leave the account deactivated."]] as const)(
  "says what an account's window says of an invitation that owns work, with nothing to type (%s)", async (status, wayOut, keep) => {
    invitation(status); value.totals.datasets = 2; await open(); const dialog = q('[role="dialog"]')!;
    expect(dialog.getAttribute("aria-label")).toBe("Delete account");
    for (const copy of ["Delete Cy Marsh’s account?", "Everything the account owns is deleted with it. This cannot be undone.", "2 datasets", `To keep this person’s work for the team, ${keep}`]) expect(dialog.textContent).toContain(copy);
    expect(dialog.textContent).not.toContain("Nothing else is lost");
    expect(q("input")).toBeNull(); expect(button(wayOut)).toBeTruthy();
    expect(button("Delete account").disabled).toBe(false);
  });
it.each([[false, "account", "Keep deactivated"], [true, "invitation", "Cancel"]] as const)("says that it checks what the person owns, and nothing about it before the answer (an invitation: %s)", async (invited, what, wayOut) => {
  if (invited) invitation();
  let answer!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(resolve => { answer = resolve; })));
  await open();
  expect(q('[role="dialog"]')!.textContent).toBe(`Delete Cy Marsh’s ${what}?Checking what Cy owns…${wayOut}Delete ${what}`);
  expect(button(`Delete ${what}`).disabled).toBe(true);
  // Both places stand from the start, so that the answer is read out.
  expect(host.document.querySelectorAll('[aria-live="polite"]')).toHaveLength(2);
  await act(async () => answer(Response.json(value)));
  expect(q('[role="dialog"]')!.textContent).not.toContain("Checking");
});
it("stays busy until the page has taken the deletion in", async () => {
  let taken!: () => void;
  done.mockImplementation(() => new Promise<void>(resolve => { taken = resolve; }));
  await open(); await type(value.account.email); await click("Delete account");
  expect(done).toHaveBeenCalledOnce(); expect(button("Keep deactivated").disabled).toBe(true);
  await act(async () => taken());
  expect(button("Keep deactivated").disabled).toBe(false);
});
it("shows a failure that may hide an accepted deletion only once the page has looked", async () => {
  let looked!: () => void;
  refused.mockImplementation(() => new Promise<void>(resolve => { looked = resolve; }));
  await open(); await type(value.account.email);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { code: "internal", message: "Something broke." } }, { status: 500 })));
  await click("Delete account");
  expect(refused).toHaveBeenCalledOnce(); expect(q('[role="alert"]')).toBeNull(); expect(button("Keep deactivated").disabled).toBe(true);
  await act(async () => looked());
  expect(q('[role="alert"]')!.textContent).toContain("Something broke."); expect(button("Keep deactivated").disabled).toBe(false);
});
it("requires a fresh preview and new typing after a stale refusal", async () => {
  refusal = "deletion_changed"; await open(); await type(value.account.email); await click("Delete account");
  expect(done).not.toHaveBeenCalled(); expect(refused).toHaveBeenCalledOnce(); expect(button("Delete account").disabled).toBe(true);
  expect(q('[role="alert"]')!.textContent).toContain("Review a fresh deletion preview");
  value.confirmation = "b".repeat(64); value.totals.maps = 4; refusal = null;
  await click("Review again"); expect(q('[role="dialog"]')!.textContent).toContain("4 maps");
  expect(button("Delete account").disabled).toBe(true); await type(value.account.email); await click("Delete account");
  expect(calls.filter(call => call.startsWith("GET"))).toHaveLength(2); expect(done).toHaveBeenCalledOnce();
});
it.each(["Keep deactivated", "Escape"])("%s restores a live connected opener without mutation", async how => {
  await open(); const opener = button("Opener"), inertWhenAsked: boolean[] = [], connectedWhenAsked: boolean[] = [];
  const focus = opener.focus.bind(opener); opener.focus = () => { inertWhenAsked.push(opener.closest("[inert]") !== null); connectedWhenAsked.push(opener.isConnected); focus(); };
  expect(host.document.activeElement).toBe(q('[role="dialog"]')); expect(opener.closest("[inert]")).not.toBeNull();
  if (how !== "Escape") await click(how); else await key("Escape");
  expect(q('[role="dialog"]')).toBeNull(); expect(host.document.activeElement).toBe(opener);
  expect(inertWhenAsked).toEqual([false]); expect(connectedWhenAsked).toEqual([true]); expect(calls.some(c => c.startsWith("DELETE"))).toBe(false);
});
it("contains Tab and Shift+Tab among the armed controls", async () => {
  await open(); await type(value.account.email);
  const first = q("input") as HostElement, last = button("Delete account");
  // The small DOM host has no layout or pseudo-selector engine. Supply the
  // real dialog's enabled stops; the browser journey proves actual tab order.
  const card = q('[role="dialog"]')!;
  card.querySelectorAll = () => [first, button("Keep deactivated"), last];
  last.focus(); await key("Tab"); expect(host.document.activeElement).toBe(first);
  first.focus(); await key("Tab", true); expect(host.document.activeElement).toBe(last);
});
it("routes an already accepted preview to the pending surface without another DELETE", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ id: "already", state: "needs-retry" })));
  await open(); expect(done).toHaveBeenCalledExactlyOnceWith({ id: "already", state: "needs-retry" });
});
it("keeps a failed preview unarmed until a successful review", async () => {
  const ordinary = globalThis.fetch;
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { code: "internal", message: "Preview unavailable." } }, { status: 500 })));
  await open(); expect(button("Delete account").disabled).toBe(true); expect(q('[role="alert"]')!.textContent).toContain("Preview unavailable.");
  vi.stubGlobal("fetch", ordinary); await click("Review again");
  expect(button("Delete account").disabled).toBe(true); await type(value.account.email);
  expect(button("Delete account").disabled).toBe(false);
});
it("does not dismiss or duplicate an in-flight deletion", async () => {
  let settle!: (response: Response) => void;
  const ordinary = globalThis.fetch;
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => init?.method === "DELETE"
    ? new Promise<Response>(resolve => { settle = resolve; }) : ordinary(url, init)));
  await open(); await type(value.account.email); await click("Delete account");
  await key("Escape"); expect(q('[role="dialog"]') !== null).toBe(true);
  expect(button("Keep deactivated").disabled).toBe(true); expect(button("Delete account").disabled).toBe(true);
  expect(done).not.toHaveBeenCalled();
  await act(async () => settle(Response.json({ id: "deletion", state: "pending" }, { status: 202 })));
  expect(done).toHaveBeenCalledExactlyOnceWith({ id: "deletion", state: "pending" });
});
