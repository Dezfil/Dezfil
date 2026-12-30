import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Account } from "@/lib/metadata/accounts";
import type { PendingDeletion, ReadablePendingDeletion } from "@/lib/auth/account-deletion-status";
import { installDomHost } from "../testing/dom-host";
import { UsersScreen } from "./UsersScreen";
import { endedDeletions } from "./use-users-list";

/**
 * People being deleted, on the Users page: the group of their own, the line
 * that follows from the list, the note over one that got stuck, and what the
 * page says when one is over. The server is a stand-in that holds a list and
 * the deletions it knows.
 */

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

const base = { isAdmin: false, isOriginal: false, createdAt: "2026-01-01", updatedAt: "2026-01-01" };
const cy: Account = { ...base, id: "cy", name: "Cy Marsh", email: "cy@example.test", sqlName: "cy_marsh", status: "deactivated", lastSignInAt: "2026-01-01" };
const bo: Account = { ...base, id: "bo", name: "Bo Quill", email: "bo@example.test", sqlName: "bo_quill", status: "invited", lastSignInAt: null };
const ada: Account = { ...base, id: "ada", name: "Ada Okafor", email: "ada@example.test", sqlName: "ada_okafor", status: "active", lastSignInAt: "2026-01-01" };
const entry = ({ id, name, email, isAdmin, lastSignInAt }: Account, state: ReadablePendingDeletion["state"] = "pending"): ReadablePendingDeletion =>
  ({ id: `${id}-deletion`, state, invited: lastSignInAt === null, account: { id, name, email, isAdmin } });

let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>, calls: string[];
/** What the server holds, and how the next deletion or Finish deleting ends. */
let listed: Account[], known: PendingDeletion[], result: "pending" | "needs-retry" | "completed", waiting: number;
/** Answers in place of the server's own, by call. */
let instead: Record<string, () => Response | Promise<Response>>;
const refusal = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status });
const unreachable = (): never => { throw new TypeError("fetch failed"); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  host = installDomHost(); const container = host.document.createElement("div"); host.document.body.appendChild(container); root = createRoot(container as unknown as Element);
  listed = [ada, cy]; known = []; result = "completed"; waiting = 0; calls = []; instead = {};
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = `${init?.method ?? "GET"} ${url}`; calls.push(call);
    if (instead[call]) return instead[call]();
    if (url === "/api/config") return Response.json({ externalSignIn: { enabled: false } });
    if (url === "/api/account") return Response.json({ account: { ...ada, id: "me", isAdmin: true } });
    if (call === "GET /api/users") return Response.json({ users: listed, deletions: known });
    if (url.endsWith("/deletion-preview")) {
      const person = listed.find(user => url === `/api/users/${user.id}/deletion-preview`)!;
      return Response.json({ account: person, invited: person.lastSignInAt === null, totals: {}, people: 0, you: false, confirmation: "a".repeat(64) });
    }
    const id = url.split("/")[url.includes("/deletions/") ? 4 : 3];
    const deletion = url.includes("/deletions/") ? known.find(value => value.id === id) : entry(listed.find(user => user.id === id)!);
    if (!deletion || deletion.state === "unreadable") return refusal(404, "not_found", "Deletion not found.");
    if (call.startsWith("GET")) return Response.json({ id, state: deletion.state, ...(deletion.state === "pending" ? { admittedReads: waiting } : {}) });
    listed = listed.filter(user => user.id !== deletion.account.id);
    known = [...known.filter(value => value.id !== deletion.id), ...(result === "completed" ? [] : [{ ...deletion, state: result }])];
    return Response.json({ id: deletion.id, state: result }, { status: result === "completed" ? 200 : 202 });
  }));
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const q = (selector: string) => host.document.querySelector(selector);
const all = (selector: string) => host.document.querySelectorAll(selector);
const text = () => host.document.body.textContent;
const buttons = (label: string) => (q('[role="dialog"]') ?? host.document).querySelectorAll("button").filter(b => b.textContent === label);
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const click = async (label: string) => { await act(async () => { buttons(label)[0].click(); }); await wait(0); };
const mount = async () => { await act(async () => root.render(<UsersScreen />)); await wait(0); };
const reload = async () => { await act(async () => root.render(<div />)); await mount(); };
const statuses = () => all('[role="status"]').map(element => element.textContent);
const alerts = () => all('[role="alert"]').map(element => element.querySelector("p")!.textContent);
const rowOf = (name: string) => all("[data-deletion]").find(row => row.textContent.includes(name))!;
const reads = (call: string) => calls.filter(value => value === call).length;
async function deletePerson(person: Account) {
  await act(async () => { all("button[aria-expanded]").find(button => button.textContent.includes(person.name))!.click(); });
  const label = person.lastSignInAt === null ? "Delete invitation" : "Delete account";
  buttons(label)[0].focus(); await click(label);
  if (person.lastSignInAt !== null) {
    const input = q('[role="dialog"]')!.querySelector("input")!, key = Object.keys(input).find(name => name.startsWith("__reactProps$"))!;
    await act(async () => (input as unknown as Record<string, { onChange: (event: unknown) => void }>)[key].onChange({ target: { value: person.email } }));
  }
}
const RUNS = "Cy Marsh’s account is being deleted. You can leave this page.", OVER = "Cy Marsh’s account is deleted.";
const STUCK = "Cy Marsh’s account could not be deleted completely. It stays closed: nobody can sign in to it or open its work.";

it("focuses search after the closing dialog releases the page and removes its opener", async () => {
  await mount(); await deletePerson(cy); const search = q('input[aria-label="Search users"]')!, observations: boolean[] = [], connected: boolean[] = [];
  const focus = search.focus.bind(search); search.focus = () => { observations.push(search.closest("[inert]") !== null); connected.push(search.isConnected); focus(); };
  expect(search.closest("[inert]")).not.toBeNull();
  await click("Delete account");
  expect(q('[role="dialog"]')).toBeNull();
  expect(observations).toEqual([false]); expect(connected).toEqual([true]); expect(host.document.activeElement === search).toBe(true);
});

it("says that a deletion is over once a fresh list no longer holds the person, never as running first, until the line is closed", async () => {
  await mount(); await deletePerson(cy);
  const seen: string[] = [];
  const list = Promise.withResolvers<Response>();
  instead["GET /api/users"] = () => list.promise;
  await click("Delete account");
  // The server is through with it; the page waits for the list to say so.
  seen.push(...statuses()); expect(q('[role="dialog"]')).not.toBeNull();
  await act(async () => list.resolve(Response.json({ users: listed, deletions: known }))); await wait(0);
  expect(q('[role="dialog"]')).toBeNull();
  expect(seen.join()).not.toContain("being deleted");
  expect(statuses()).toEqual([OVER]); expect(text()).not.toContain("Being deleted");
  await wait(60_000); expect(statuses()).toEqual([OVER]);
  await act(async () => { q('button[aria-label="Dismiss"]')!.click(); });
  expect(statuses()).toEqual([]);
});

it.each([["account", cy, RUNS, OVER], ["invitation", bo, "Bo Quill’s invitation is being deleted. You can leave this page.", "Bo Quill’s invitation is deleted."]] as const)(
  "says that an %s is being deleted while it runs, after a reload too, and then that it is deleted", async (_what, person, runs, over) => {
    listed = [ada, person]; result = "pending"; await mount(); await deletePerson(person);
    await click(person === bo ? "Delete invitation" : "Delete account");
    for (const again of [false, true]) {
      if (again) await reload();
      expect(statuses()).toEqual([runs]); expect(text()).toContain("Being deleted · 1");
      expect(text()).not.toContain("is deleted"); expect(buttons("Finish deleting")).toEqual([]);
    }
    await wait(3000); expect(statuses()).toEqual([runs]);
    known = []; await wait(3000);
    expect(statuses()).toEqual([over]); expect(text()).not.toContain("Being deleted");
    // Nothing is left to watch.
    const before = calls.length; await wait(9000); expect(calls).toHaveLength(before);
  });

it("gives a person being deleted the round initials and a row that does not open, at the end of the list", async () => {
  known = [entry(bo)]; await mount();
  expect(rowOf("Bo Quill").querySelector("[data-face]")!.textContent).toBe("BQ");
  expect(rowOf("Bo Quill").querySelectorAll("button")).toEqual([]);
  expect(text().indexOf("Deactivated · 1")).toBeLessThan(text().indexOf("Being deleted · 1"));
});

it("shows only the deletion where the profile and the deletion coexist", async () => {
  known = [entry(cy)]; await mount();
  expect(all("button[aria-expanded]").map(button => button.textContent)).toEqual([expect.stringContaining("Ada Okafor")]);
  expect(text()).not.toContain("Deactivated ·");
});

it("says one line for several, and counts those that ended while nobody looked", async () => {
  listed = [ada]; known = [entry(cy), entry(bo)]; await mount();
  expect(statuses()).toEqual(["2 deletions are running. You can leave this page."]); expect(all("[data-deletion]")).toHaveLength(2);
  known = [entry(bo)]; await wait(3000);
  expect(statuses()).toEqual(["Bo Quill’s invitation is being deleted. You can leave this page.", OVER]);
  known = []; await wait(3000);
  expect(statuses()).toEqual(["2 deletions are done."]);
});

it("words the work a deletion waits for in its row", async () => {
  listed = [ada]; known = [entry(cy)]; waiting = 2; await mount();
  const words = () => rowOf("Cy Marsh").querySelectorAll("[title]").map(element => element.getAttribute("title")).at(-1);
  for (const [count, says] of [[2, "Deleting · waiting for 2 running jobs"], [1, "Deleting · waiting for 1 running job"], [0, "Deleting"]] as const) {
    waiting = count; await wait(3000); expect(words()).toBe(says); expect(rowOf("Cy Marsh").textContent.endsWith(says)).toBe(true);
  }
});

it("offers Finish deleting in the note over one that got stuck, there alone, and says once it is over", async () => {
  listed = [ada]; known = [entry(cy)]; await mount();
  known = [entry(cy, "needs-retry")]; await wait(3000);
  for (const again of [false, true]) {
    if (again) await reload();
    expect(alerts()).toEqual([STUCK]); expect(statuses()).toEqual([]);
    expect(rowOf("Cy Marsh").textContent).toContain("Deletion unfinished");
    expect(rowOf("Cy Marsh").querySelector("[data-danger]")).not.toBeNull();
    expect(buttons("Finish deleting")).toHaveLength(1); expect(rowOf("Cy Marsh").querySelectorAll("button")).toEqual([]);
  }
  await click("Finish deleting");
  expect(calls).toContain("POST /api/users/deletions/cy-deletion/finish");
  expect(alerts()).toEqual([]); expect(statuses()).toEqual([OVER]);
  expect(host.document.activeElement === q('input[aria-label="Search users"]')).toBe(true);
});

it("goes back to running when Finish deleting takes longer, and to unfinished when it fails again", async () => {
  listed = [ada]; known = [entry(cy, "needs-retry")]; result = "pending"; await mount(); await click("Finish deleting");
  expect(alerts()).toEqual([]); expect(statuses()).toEqual([RUNS]);
  known = [entry(cy, "needs-retry")]; await wait(3000);
  expect(alerts()).toEqual([STUCK]); expect(statuses()).toEqual([]);
});

it("notices that another admin finished a stuck one, by itself and on Finish deleting", async () => {
  listed = [ada]; known = [entry(cy, "needs-retry")]; await mount();
  known = []; await wait(3000);
  expect(alerts()).toEqual([]); expect(statuses()).toEqual([OVER]);
  known = [entry(cy, "needs-retry")]; await reload(); known = [];
  await click("Finish deleting");
  expect(alerts()).toEqual([]); expect(statuses()).toEqual([OVER]);
});

it("never turns a failed Finish deleting into a deletion", async () => {
  listed = [ada]; known = [entry(cy, "needs-retry")]; instead["POST /api/users/deletions/cy-deletion/finish"] = () => refusal(500, "internal", "Could not finish.");
  await mount(); await click("Finish deleting");
  expect(alerts()).toEqual(["Could not finish.", STUCK]); expect(statuses()).toEqual([]);
});

it("shows a person whose deletion never began as they are, and says that they were not deleted", async () => {
  known = [entry(cy)]; await mount();
  known = []; await wait(3000);
  expect(alerts()).toEqual(["Cy Marsh’s account was not deleted. Try again."]); expect(statuses()).toEqual([]);
  expect(all("button[aria-expanded]").some(button => button.textContent.includes("Cy Marsh"))).toBe(true);
});

it("keeps the running line, and claims nothing, while the server answers nobody", async () => {
  listed = [ada]; known = [entry(cy)]; await mount();
  const status = "GET /api/users/deletions/cy-deletion";
  instead = { [status]: unreachable, "GET /api/users": unreachable }; await wait(3000);
  // The status says that it is gone, and the list does not come.
  instead = { [status]: () => refusal(404, "not_found", "Deletion not found."), "GET /api/users": () => new Response("busy", { status: 503 }) }; await wait(3000);
  expect(statuses()).toEqual([RUNS]); expect(alerts()).toEqual([]);
  known = []; instead = {}; await wait(3000);
  expect(statuses()).toEqual([OVER]);
});

describe("a deletion whose answer got lost", () => {
  /** The server does what was asked, or not, and the answer never comes. */
  const lose = (happens: () => void) => { instead["DELETE /api/users/cy"] = () => { happens(); throw new TypeError("fetch failed"); }; };
  const list = () => { const slow = Promise.withResolvers<Response>(); instead["GET /api/users"] = () => slow.promise;
    return async () => { delete instead["GET /api/users"]; await act(async () => slow.resolve(Response.json({ users: listed, deletions: known }))); await wait(0); }; };
  const onSearch = () => host.document.activeElement === q('input[aria-label="Search users"]');

  it.each([
    ["runs", () => { listed = [ada]; known = [entry(cy)]; }, [RUNS], []],
    ["got stuck", () => { listed = [ada]; known = [entry(cy, "needs-retry")]; }, [], [STUCK]],
    ["is over", () => { listed = [ada]; }, [OVER], []],
    ["cannot be read", () => { listed = [ada]; known = [{ id: "cy-deletion", state: "unreadable" }]; }, [], ["Deletion cy-deletion cannot be read."]],
  ] as const)("closes the window once the list says that it %s, and never offers to review it again", async (_how, happens, says, warns) => {
    await mount(); await deletePerson(cy); lose(happens); const comes = list();
    await click("Delete account");
    expect(buttons("Review again")).toEqual([]);
    await comes();
    expect(q('[role="dialog"]')).toBeNull(); expect(statuses()).toEqual(says); expect(alerts()).toEqual(warns); expect(onSearch()).toBe(true);
  });

  it("offers to review it again where it never began", async () => {
    await mount(); await deletePerson(cy); lose(() => {}); await click("Delete account");
    expect(buttons("Review again")).toHaveLength(1); expect(statuses()).toEqual([]);
    // It arrives after all, and the fresh preview says so.
    listed = [ada]; known = [entry(cy)]; instead["GET /api/users/cy/deletion-preview"] = () => Response.json({ id: "cy-deletion", state: "pending" });
    await click("Review again");
    expect(q('[role="dialog"]')).toBeNull(); expect(statuses()).toEqual([RUNS]);
  });

  it("closes the window over a person whom another admin deleted meanwhile", async () => {
    await mount(); listed = [ada];
    instead["GET /api/users/cy/deletion-preview"] = () => refusal(404, "not_found", "Account not found.");
    await act(async () => { all("button[aria-expanded]").find(button => button.textContent.includes("Cy Marsh"))!.click(); });
    await click("Delete account");
    expect(q('[role="dialog"]')).toBeNull(); expect(statuses()).toEqual([OVER]);
  });
});

it("counts a person once when two lists come before the page is drawn again", async () => {
  await mount(); await deletePerson(cy);
  const slow: PromiseWithResolvers<Response>[] = [];
  instead["DELETE /api/users/cy"] = () => refusal(409, "deletion_changed", "Review a fresh deletion preview.");
  instead["GET /api/users"] = () => { const one = Promise.withResolvers<Response>(); slow.push(one); return one.promise; };
  await click("Delete account");
  delete instead["DELETE /api/users/cy"]; await click("Review again"); const input = q('[role="dialog"]')!.querySelector("input")!;
  await act(async () => (input as unknown as Record<string, { onChange: (event: unknown) => void }>)[Object.keys(input).find(name => name.startsWith("__reactProps$"))!].onChange({ target: { value: cy.email } }));
  await click("Delete account");
  const list = () => Response.json({ users: listed, deletions: known });
  // The first list was asked for before the deletion, so the page asks anew.
  await act(async () => slow[0].resolve(list())); await wait(0);
  expect(slow).toHaveLength(3);
  await act(async () => { slow[1].resolve(list()); slow[2].resolve(list()); }); await wait(0);
  expect(q('[role="dialog"]')).toBeNull(); expect(statuses()).toEqual([OVER]);
});

it("takes no list that was asked for before the deletion began", async () => {
  result = "pending"; await mount(); await deletePerson(cy);
  // A refusal has the page read the list again; the answer is slow, and by
  // the time it comes it is older than the deletion.
  const slow = Promise.withResolvers<Response>(), old = Response.json({ users: listed, deletions: [] });
  instead["DELETE /api/users/cy"] = () => refusal(409, "deletion_changed", "Review a fresh deletion preview.");
  instead["GET /api/users"] = () => slow.promise;
  await click("Delete account");
  instead = {}; await click("Review again"); const input = q('[role="dialog"]')!.querySelector("input")!;
  await act(async () => (input as unknown as Record<string, { onChange: (event: unknown) => void }>)[Object.keys(input).find(name => name.startsWith("__reactProps$"))!].onChange({ target: { value: cy.email } }));
  await click("Delete account");
  await act(async () => slow.resolve(old)); await wait(0);
  expect(alerts()).toEqual([]); expect(statuses()).toEqual([RUNS]); expect(text()).toContain("Being deleted · 1");
});

it("says in red that a deletion cannot be read, without hiding unrelated users", async () => {
  known = [{ id: "stuck-deletion", state: "unreadable" }]; await mount();
  expect(alerts()).toEqual(["Deletion stuck-deletion cannot be read."]);
  expect(text()).toContain("Cy Marsh"); expect(buttons("Finish deleting")).toEqual([]);
  expect(all("button").find(value => value.textContent.trim() === "Invite")!.disabled).toBe(false);
});

it("says so too when one it watches can no longer be read", async () => {
  listed = [ada]; known = [entry(cy)]; await mount();
  known = [{ id: "cy-deletion", state: "unreadable" }];
  instead["GET /api/users/deletions/cy-deletion"] = () => refusal(409, "deletion_unreadable", "The deletion record cannot be read.");
  await wait(3000);
  expect(alerts()).toEqual(["Deletion cy-deletion cannot be read."]); expect(statuses()).toEqual([]);
  const before = calls.length; await wait(9000); expect(calls).toHaveLength(before);
});

it("stops asking when the page goes away", async () => {
  listed = [ada]; known = [entry(cy)]; await mount(); await wait(3000);
  expect(reads("GET /api/users/deletions/cy-deletion")).toBe(1);
  await act(async () => root.render(<div />)); await wait(9000);
  expect(reads("GET /api/users/deletions/cy-deletion")).toBe(1);
});

describe("what became of a deletion", () => {
  const ended = (known: ReadablePendingDeletion[], fresh: Parameters<typeof endedDeletions>[1]) => {
    const { done, neverBegan } = endedDeletions(known, fresh);
    return [done.map(one => one.id), neverBegan.map(one => one.id)];
  };
  it.each<[string, Parameters<typeof endedDeletions>[1], [string[], string[]]]>([
    ["still on the list", { users: [ada], deletions: [entry(cy, "needs-retry")] }, [[], []]],
    ["on the list, no longer readable", { users: [ada], deletions: [{ id: "cy-deletion", state: "unreadable" }] }, [[], []]],
    ["gone, and the person too", { users: [ada], deletions: [] }, [["cy-deletion"], []]],
    ["gone, and the person still there", { users: [ada, cy], deletions: [] }, [[], ["cy-deletion"]]],
    ["gone, and the person in another deletion", { users: [ada], deletions: [{ ...entry(cy), id: "newer" }] }, [[], []]],
  ])("is told by the list: %s", (_how, fresh, told) => {
    expect(ended([entry(cy)], fresh)).toEqual(told);
  });
});
