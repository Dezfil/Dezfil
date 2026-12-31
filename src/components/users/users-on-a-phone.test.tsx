import { act, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Account } from "@/lib/metadata/accounts";
import { HostElement } from "../testing/dom-host";
import { mountForm } from "../testing/field-host";
import { formatDay } from "../when";
import { UsersScreen } from "./UsersScreen";

/**
 * The Users page in a window of a phone's size: a card per person that says
 * who they are and how they stand, with all of their buttons in it. The
 * question before one of them names the person, and a refusal is told where
 * it was asked.
 */

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
let scrolled: HostElement[] = [];
Object.assign(HostElement.prototype, { scrollIntoView(this: HostElement) { scrolled.push(this); } });

const base = { isAdmin: false, isOriginal: false, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", lastSignInAt: "2026-02-03T00:00:00Z" };
let users: Account[], refuse: string | null, calls: string[];
let form: ReturnType<typeof mountForm>;

beforeEach(() => {
  users = [
    { ...base, id: "lena", name: "Lena Vogel", email: "lena@example.test", sqlName: "lena", status: "active", isAdmin: true },
    { ...base, id: "mara", name: "Mara Klein-Ostermann", email: "mara@example.test", sqlName: "mara", status: "active" },
    { ...base, id: "aylin", name: "Aylin Demir", email: "aylin@example.test", sqlName: "aylin", status: "invited", lastSignInAt: null },
    { ...base, id: "tom", name: "Tom Berger", email: "tom@example.test", sqlName: "tom", status: "deactivated" },
  ];
  refuse = null; calls = []; scrolled = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const asks = (init?.method ?? "GET") !== "GET";
    if (asks) calls.push(`${init!.method} ${url}`);
    if (asks && refuse) return Response.json({ error: { code: "last_admin", message: refuse } }, { status: 409 });
    if (url === "/api/config") return Response.json({ externalSignIn: { enabled: false } });
    if (url === "/api/account") return Response.json({ account: users[0] });
    if (url === "/api/users") return Response.json({ users, deletions: [{ id: "d", state: "pending", invited: false, account: { id: "ida", name: "Ida Brandt", email: "ida@example.test", isAdmin: false } }] });
    const id = url.split("/")[3];
    if (url.endsWith("/sign-in-link")) return Response.json({ account: users.find((user) => user.id === id), signInUrl: "https://dezfil.example/redeem#secret=once", expiresAt: "2026-03-01T00:00:00Z" });
    users = users.map((user) => (user.id === id ? { ...user, ...JSON.parse(init!.body as string) } : user));
    return Response.json({ account: users.find((user) => user.id === id) });
  }));
  form = mountForm();
  Object.assign(form.document.documentElement, { clientWidth: 390, clientHeight: 844 });
  Object.assign(form.document.defaultView!, { matchMedia: () => ({ matches: true }), setTimeout, clearTimeout });
});
afterEach(() => { form.unmount(); vi.unstubAllGlobals(); });

const show = async () => { await form.render(<UsersScreen />); await form.settle(); };
const card = (name: string) => form.all("button[aria-expanded]").find((b) => b.textContent.includes(name))!;
const open = async (name: string) => { await form.press(card(name)); await form.settle(); };
const press = async (name: string, within: HostElement = form.document.body) => { await form.press(within.querySelectorAll("button").find((b) => b.textContent.trim() === name)!); await form.settle(); };
/** The window that asks on a phone; a wide window asks in the row. */
const question = () => form.all('[role="dialog"]')[0];

describe.each([["phone", 390, 844], ["wide window", 1280, 720]])("a sign-in link in a %s", (_, clientWidth, clientHeight) => {
  const link = () => form.all("input").find((input) => (input.value ?? "").includes("#secret="));
  const reset = async (name: string) => {
    await open(name); await press("Reset password");
    await press("Reset password", question());
  };
  beforeEach(() => { Object.assign(form.document.documentElement, { clientWidth, clientHeight }); });

  it("stays with its person until it is put away, whoever is opened meanwhile", async () => {
    await show(); await reset("Mara");
    expect(link()).toBeTruthy();
    await open("Lena");
    expect(link()).toBeUndefined();
    await open("Mara");
    expect(link()).toBeTruthy();
    // The card was opened by its own line, which keeps the focus.
    expect(form.document.activeElement).toBe(card("Mara"));
    await open("Mara"); await open("Mara");
    expect(link()).toBeTruthy();
    await press("Invite");
    await open("Mara");
    expect(link()).toBeTruthy();
    await press("Done");
    expect(link()).toBeUndefined();
    await open("Lena"); await open("Mara");
    expect(link()).toBeUndefined();
    expect(form.button("Reset password")).toBeTruthy();
  });

  it("stands there for each person who was given one", async () => {
    await show(); await reset("Mara");
    await open("Aylin"); await press("New sign-in link"); await press("New sign-in link", question());
    expect(form.document.body.textContent).toContain("give it to Aylin yourself");
    await open("Mara");
    expect(form.document.body.textContent).toContain("give it to Mara yourself");
    await press("Done"); await open("Aylin");
    expect(form.document.body.textContent).toContain("give it to Aylin yourself");
  });
});

describe("Users on a phone", () => {
  it("says on each card who a person is and how they stand, with no table over it", async () => {
    await show();
    expect(form.document.body.getAttribute("data-phone-page")).toBe("beside");
    expect(form.document.body.textContent).not.toContain("Last sign-in");
    expect(card("Lena").textContent).toBe("LVLena VogelYoulena@example.testAdmin · Active");
    expect(card("Mara").textContent).toContain("mara@example.testMember · Active");
    expect(card("Aylin").textContent).toContain("Member · Invited");
    expect(card("Tom").textContent).toContain("Member · Deactivated");
    expect(form.one("[data-deletion]").textContent).toContain("ida@example.test");
  });

  it("holds the facts and every button in the open card", async () => {
    await show(); await open("Mara");
    expect(form.all("p").some((p) => p.textContent.includes(`Last sign-in ${formatDay(base.lastSignInAt)}`))).toBe(true);
    for (const name of ["Reset password", "Make admin", "Deactivate"]) expect(form.button(name)).toBeTruthy();
    await open("Aylin");
    expect(form.all("p").some((p) => p.textContent.includes("Last sign-in Never"))).toBe(true);
  });

  it("names the person in the question before Deactivate, and does nothing on Cancel", async () => {
    await show(); await open("Mara"); await press("Deactivate");
    expect(question().getAttribute("aria-label")).toBe("Deactivate Mara Klein-Ostermann?");
    expect(question().textContent).toContain("Deactivate Mara Klein-Ostermann?");
    expect(question().textContent).toContain("Their work stays here.");
    await press("Cancel", question());
    expect(question()).toBeUndefined(); expect(calls).toEqual([]);
    expect(form.document.activeElement).toBe(form.button("Deactivate"));
    await press("Deactivate"); await press("Deactivate", question());
    expect(calls).toEqual(["PATCH /api/users/mara"]);
    expect(question()).toBeUndefined();
    expect(card("Mara").textContent).toContain("Member · Deactivated");
  });

  it("names the person in the question before a new link, and hands the link over in the card", async () => {
    await show(); await open("Mara"); await press("Reset password");
    expect(question().getAttribute("aria-label")).toBe("Reset the password of Mara Klein-Ostermann?");
    await press("Reset password", question());
    expect(question()).toBeUndefined();
    expect(form.document.activeElement).toBe(form.button("Copy link"));
    await press("Done");
    await open("Aylin"); await press("New sign-in link");
    expect(question().getAttribute("aria-label")).toBe("Make a new sign-in link for Aylin Demir?");
  });

  it("tells a refusal in the question, which stays open", async () => {
    await show(); await open("Lena"); await open("Mara"); await press("Deactivate");
    refuse = "Keep at least one active admin.";
    await press("Deactivate", question());
    expect(question().querySelector('[role="alert"]')!.textContent).toContain("Keep at least one active admin.");
    await press("Cancel", question());
    await press("Deactivate");
    expect(question().querySelector('[role="alert"]')).toBeNull();
  });

  describe("the answer to an act on a person", () => {
    const answer = () => form.all("[data-answer]");
    const row = (name: string) => card(name).parentNode as unknown as HostElement;

    it("stands at their card with its Undo, comes into view, and leaves the focus there", async () => {
      await show(); await open("Mara"); await press("Make admin");
      expect(answer().map((a) => a.querySelector('[role="status"]')!.textContent)).toEqual(["Mara Klein-Ostermann is now an admin."]);
      expect(row("Mara").querySelectorAll("[data-answer]")).toHaveLength(1);
      expect(form.all('[role="status"]').filter((s) => s.textContent.includes("is now an admin"))).toHaveLength(1);
      expect(scrolled.at(-1)).toBe(answer()[0]);
      await press("Undo");
      expect(answer()[0].textContent).toBe("Mara Klein-Ostermann is no longer an admin.");
      expect(scrolled).toContain(answer()[0]);
      expect(form.document.activeElement).toBe(card("Mara"));
    });

    it("goes with the card to where the person stands now", async () => {
      await show(); await open("Mara"); await press("Deactivate"); await press("Deactivate", question());
      expect(row("Mara").querySelector("[data-answer]")!.textContent).toContain("Mara Klein-Ostermann is deactivated.");
      expect(scrolled.at(-1)).toBe(answer()[0]);
    });

    it("stands at their card where the server refused, until it is dismissed", async () => {
      await show(); await open("Lena"); await open("Mara");
      refuse = "The service is busy.";
      await press("Make admin");
      expect(row("Mara").querySelector('[role="alert"]')!.textContent).toContain("The service is busy.");
      expect(form.all('[role="alert"]')).toHaveLength(1);
      expect(scrolled.at(-1)).toBe(answer()[0]);
      await form.press(form.button("Dismiss")); await form.settle();
      expect(answer()).toHaveLength(0);
    });

    it("stands over the list where a search has left the person out", async () => {
      await show(); await open("Mara"); await press("Make admin");
      await form.typeIn(form.one('[aria-label="Search users"]'), "aylin"); await form.settle();
      expect(answer()).toHaveLength(0);
      expect(form.all('[role="status"]').map((s) => s.textContent)).toContain("Mara Klein-Ostermann is now an admin.");
    });
  });

  it("asks nothing of a person whose card is closed, as the window gets narrow", async () => {
    const sized = (clientWidth: number, clientHeight: number) => {
      Object.assign(form.document.documentElement, { clientWidth, clientHeight });
      return act(async () => { (form.document.defaultView as unknown as { dispatchEvent: (e: object) => void }).dispatchEvent({ type: "resize" }); });
    };
    await sized(1280, 720);
    await show(); await open("Mara"); await press("Deactivate"); await open("Lena");
    await sized(390, 844);
    expect(question()).toBeUndefined();
    // The one in an open row is asked on.
    await sized(1280, 720);
    await open("Mara"); await press("Deactivate");
    await sized(390, 844);
    expect(question().getAttribute("aria-label")).toBe("Deactivate Mara Klein-Ostermann?");
  });

  it("asks in the row, as it did, in a wide window", async () => {
    Object.assign(form.document.documentElement, { clientWidth: 1280, clientHeight: 720 });
    await show(); await open("Mara"); await press("Deactivate");
    expect(question()).toBeUndefined();
    expect(form.document.body.textContent).toContain("Last sign-in");
    expect(form.document.body.textContent).toContain("Browser sessions will end");
  });
});
