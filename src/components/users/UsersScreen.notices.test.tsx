import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Account } from "@/lib/metadata/accounts";
import type { PendingDeletion } from "@/lib/auth/account-deletion-status";
import { HostElement, HostEvent, installDomHost } from "../testing/dom-host";
import { UsersScreen } from "./UsersScreen";

/**
 * What an admin just did, said in a sentence over the list, with Undo where
 * one press takes it back; and the page of a reader who is no longer an
 * admin. The server is a stand-in that changes the accounts it is asked to.
 */

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
Object.assign(HostElement.prototype, { scrollIntoView() {} });

const base = { isAdmin: false, isOriginal: false, createdAt: "2026-01-01", updatedAt: "2026-01-01", lastSignInAt: "2026-01-02" };
let users: Account[], deletions: PendingDeletion[], admin: boolean, refuse: Record<string, () => Response>, calls: string[];
let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>;
const refusal = (status: number, code: string, message: string) => () => Response.json({ error: { code, message } }, { status });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  host = installDomHost(); Object.assign(host.window, { setTimeout, clearTimeout });
  const container = host.document.createElement("div"); host.document.body.appendChild(container); root = createRoot(container as unknown as Element);
  users = [
    { ...base, id: "lena", name: "Lena Vogel", email: "lena@example.test", sqlName: "lena", status: "active", isAdmin: true },
    { ...base, id: "mara", name: "Mara Klein", email: "mara@example.test", sqlName: "mara", status: "active", pictureVersion: "p1" },
    { ...base, id: "aylin", name: "Aylin Demir", email: "aylin@example.test", sqlName: "aylin", status: "invited", lastSignInAt: null },
  ];
  deletions = []; admin = true; refuse = {}; calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = `${init?.method ?? "GET"} ${url}`; calls.push(call);
    if (refuse[call]) return refuse[call]();
    if (url === "/api/config") return Response.json({ externalSignIn: { enabled: false } });
    if (url === "/api/account") return Response.json({ account: users[0] });
    if (!admin) return refusal(403, "forbidden", "An admin account is required.")();
    if (call === "GET /api/users") return Response.json({ users, deletions });
    const id = url.split("/")[3], patch = init?.body ? JSON.parse(init.body as string) as Partial<Account> : {};
    users = users.map(user => user.id !== id ? user : { ...user, ...patch, ...(url.endsWith("/picture") ? { pictureVersion: undefined } : {}),
      ...(patch.status === "active" && user.lastSignInAt === null ? { status: "invited" } : {}) });
    return Response.json({ account: users.find(user => user.id === id) });
  }));
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const all = (selector: string) => host.document.querySelectorAll(selector);
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const button = (label: string) => all("button").find(value => value.textContent === label);
const press = async (...labels: string[]) => { for (const label of labels) { await act(async () => { button(label)!.click(); }); await wait(0); } };
const line = (name: string) => all("button[aria-expanded]").find(value => value.textContent.includes(name))!;
const mount = async () => { await act(async () => root.render(<UsersScreen />)); await wait(0); };
const open = async (name: string) => { await act(async () => { line(name).click(); }); };
const said = () => all('[role="status"]').map(element => element.textContent);
const alerts = () => all('[role="alert"]').map(element => (element.querySelector("p") ?? element).textContent);

it.each([
  ["Mara Klein", ["Deactivate", "Deactivate"], "Mara Klein is deactivated. Their work stays, read-only.", "Mara Klein is active again.", { status: "active" }],
  ["Aylin Demir", ["Deactivate", "Deactivate"], "Aylin Demir is deactivated.", "Aylin Demir’s invitation is open again. They have not signed in yet.", { status: "invited" }],
  ["Mara Klein", ["Make admin"], "Mara Klein is now an admin.", "Mara Klein is no longer an admin.", { isAdmin: false }],
] as const)("%s, %o: says it with Undo until it is closed, and after Undo says the opposite without another", async (name, steps, sentence, opposite, after) => {
  await mount(); await open(name); await press(...steps);
  expect(said()).toEqual([sentence]);
  await wait(60_000);
  expect(said()).toEqual([sentence]);
  await press("Undo");
  expect(said()).toEqual([opposite]); expect(button("Undo")).toBeUndefined();
  expect(users.find(user => user.name === name)).toMatchObject(after);
  // The button that had the focus is gone; what follows the line has it.
  expect(host.document.activeElement?.getAttribute("aria-label")).toBe("Search users");
  await wait(4000);
  expect(said()).toEqual([]);
});

it("takes admin access away with Undo, and says the rest without it", async () => {
  users[1] = { ...users[1], isAdmin: true };
  await mount(); await open("Mara Klein"); await press("Remove admin");
  expect(said()).toEqual(["Mara Klein is no longer an admin."]);
  await press("Undo"); expect(said()).toEqual(["Mara Klein is now an admin."]);
  await press("Remove picture"); expect(said()).toEqual(["Mara Klein’s picture is removed."]); expect(button("Undo")).toBeUndefined();
  await press("Deactivate", "Deactivate", "Reactivate");
  expect(said()).toEqual(["Mara Klein is active again."]); expect(button("Undo")).toBeUndefined();
});

it("closes the line without undoing anything", async () => {
  await mount(); await open("Mara Klein"); await press("Make admin");
  await act(async () => { all("button").find(value => value.getAttribute("aria-label") === "Dismiss")!.click(); });
  expect(said()).toEqual([]); expect(users[1].isAdmin).toBe(true);
});

it("shows the server's reason for a refused Undo, and reads the list again", async () => {
  await mount(); await open("Mara Klein"); await press("Make admin");
  // Another admin deactivated Mara meanwhile, and the server keeps things as they are.
  users[1] = { ...users[1], status: "deactivated" };
  refuse["PATCH /api/users/mara"] = refusal(409, "last_admin", "Keep at least one active admin.");
  const before = calls.length; await press("Undo");
  expect(alerts()).toEqual(["Keep at least one active admin."]); expect(said()).toEqual([]);
  expect(calls.slice(before)).toEqual(["PATCH /api/users/mara", "GET /api/users"]);
  expect(host.document.body.textContent).toContain("Deactivated · 1");
});

it("takes the line and its Undo away when a lost answer had changed the person back after all", async () => {
  await mount(); await open("Mara Klein"); await press("Deactivate", "Deactivate");
  expect(button("Undo")).toBeDefined();
  refuse["PATCH /api/users/mara"] = () => { users[1] = { ...users[1], status: "active" }; throw new TypeError("fetch failed"); };
  await press("Reactivate");
  expect(host.document.body.textContent).not.toContain("Deactivated · 1");
  expect(said()).toEqual([]); expect(button("Undo")).toBeUndefined();
});

it.each([
  ["changes them", () => { users[1] = { ...users[1], isAdmin: false }; }, []],
  ["deletes them", () => { deletions = [{ id: "d", state: "pending", invited: false, account: { id: "mara", name: "Mara Klein", email: "mara@example.test", isAdmin: true } }]; },
    ["Mara Klein’s account is being deleted. You can leave this page."]],
  ["does nothing to them", () => {}, ["Mara Klein is now an admin."]],
] as const)("keeps the line and its Undo only as long as the list agrees: another admin %s", async (_what, meanwhile, says) => {
  await mount(); await open("Mara Klein"); await press("Make admin");
  meanwhile();
  // A refusal in the window that deletes has the page read the list again.
  refuse["GET /api/users/aylin/deletion-preview"] = refusal(404, "not_found", "Account not found.");
  await open("Aylin Demir"); await press("Delete invitation");
  expect(said()).toEqual(says); expect(button("Undo") !== undefined).toBe(says[0] === "Mara Klein is now an admin.");
});

describe("a refusal after something that went well", () => {
  const BUSY = "The service is busy.", busy = refusal(503, "busy", BUSY);
  beforeEach(async () => { await mount(); await open("Mara Klein"); await press("Make admin"); expect(said()).toEqual(["Mara Klein is now an admin."]); });

  it.each([
    ["a change of somebody else", "PATCH /api/users/aylin", "Aylin Demir", ["Make admin"]],
    ["a change of the same person", "PATCH /api/users/mara", null, ["Remove admin"]],
    ["a picture", "DELETE /api/users/mara/picture", null, ["Remove picture"]],
    ["a sign-in link", "POST /api/users/aylin/sign-in-link", "Aylin Demir", ["New sign-in link", "New sign-in link"]],
  ] as const)("stands alone: %s", async (_what, call, name, steps) => {
    refuse[call] = busy;
    if (name) await open(name);
    await press(...steps);
    expect([alerts(), said()]).toEqual([[BUSY], []]); expect(button("Undo")).toBeUndefined();
  });

  it("stands alone in the row that invites", async () => {
    refuse["POST /api/users"] = busy;
    await act(async () => { all("button").find(one => one.textContent.includes("Invite"))!.click(); });
    for (const [label, value] of [["Name", "Ada Reed"], ["Email", "ada@example.test"]]) {
      const field = all("input").find(one => one.getAttribute("aria-label") === label)!, props = Object.keys(field).find(key => key.startsWith("__reactProps$"))!;
      await act(async () => (field as unknown as Record<string, { onChange: (event: unknown) => void }>)[props].onChange({ target: { value } }));
    }
    await act(async () => { all("form")[0].dispatchEvent(new HostEvent("submit", { bubbles: true, cancelable: true })); }); await wait(0);
    expect([alerts(), said()]).toEqual([[BUSY], []]);
  });

  it("gives way to the next thing that goes well", async () => {
    refuse["PATCH /api/users/aylin"] = busy;
    await open("Aylin Demir"); await press("Make admin");
    refuse = {}; await press("Make admin");
    expect([alerts(), said()]).toEqual([[], ["Aylin Demir is now an admin."]]);
  });
});

it("offers no Undo any more for a person who is being deleted", async () => {
  users.push({ ...base, id: "ilse", name: "Ilse Brandt", email: "ilse@example.test", sqlName: "ilse", status: "active" });
  await mount(); await open("Aylin Demir"); await press("Deactivate", "Deactivate");
  refuse["GET /api/users/aylin/deletion-preview"] = () => Response.json({ id: "aylin-deletion", state: "pending" });
  await press("Delete invitation");
  expect(button("Undo")).toBeUndefined();
  expect(said()).toEqual(["Aylin Demir’s invitation is being deleted. You can leave this page."]);
  // Another person's Undo stays.
  await open("Ilse Brandt"); await press("Make admin");
  expect(said()).toContain("Ilse Brandt is now an admin."); expect(button("Undo")).toBeDefined();
});

describe("a reader who is no longer an admin", () => {
  const gone = () => {
    const text = host.document.body.textContent;
    for (const user of users) { expect(text).not.toContain(user.name); expect(text).not.toContain(user.email); }
    expect(alerts()).toEqual(["Only admins can see this page."]);
    expect(all("a").map(link => [link.getAttribute("href"), link.textContent])).toEqual([["/", "Go to Home"]]);
    expect(host.document.activeElement?.textContent).toBe("Users");
  };

  it("sees no name any more once a change of theirs is refused, the line about the last one gone too", async () => {
    await mount(); await open("Mara Klein"); await press("Make admin");
    admin = false; await press("Undo");
    gone();
    const before = calls.length; await wait(60_000); expect(calls).toHaveLength(before);
  });

  it.each([
    ["removes a picture", ["Remove picture"]],
    ["resets a password", ["Reset password", "Reset password"]],
  ])("sees none either when the page learns it as it %s", async (_how, steps) => {
    await mount(); await open("Mara Klein"); admin = false; await press(...steps);
    gone();
  });

  it("sees none when the delete window learns it", async () => {
    await mount(); await open("Aylin Demir"); admin = false; await press("Delete invitation");
    gone(); expect(all('[role="dialog"]')).toEqual([]);
  });

  it("sees none when a deletion is watched, and none when the page opens", async () => {
    refuse["GET /api/users"] = () => Response.json({ users, deletions: [{ id: "d", state: "pending", invited: false, account: { id: "x", name: "Sven", email: "s@example.test", isAdmin: false } }] });
    await mount(); expect(said()).toEqual(["Sven’s account is being deleted. You can leave this page."]);
    admin = false; refuse = {}; await wait(3000); gone();
    await act(async () => root.render(<div />)); await mount(); gone();
  });

  it("sees none when the page opens with a list from before, and their own account says it", async () => {
    refuse["GET /api/account"] = () => Response.json({ account: { ...users[0], isAdmin: false } });
    await mount(); gone();
  });

  it("keeps the page when a change is refused for another reason that reads the same", async () => {
    await mount(); await open("Mara Klein");
    refuse["PATCH /api/users/mara"] = refusal(403, "forbidden", "This request must come from the same instance.");
    await press("Make admin");
    expect(alerts()).toEqual(["This request must come from the same instance."]);
    expect(host.document.body.textContent).toContain("Mara Klein");
  });
});
