import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiToken } from "@/lib/metadata/auth-credentials";
import { HostEvent, installDomHost, type HostElement } from "../testing/dom-host";
import { TokensCard } from "./TokensCard";
import { formatDay, formatExactTime } from "../when";

/**
 * The Tokens card with expiries: each token's meta line says when it
 * was made, when it expires and Expired once it has, beside Last used and
 * Never used, and one that was revoked is not listed again; beside Create, one quiet line says how long a new token lasts,
 * and nothing under Never. The token routes and the runtime read are
 * fakes; the clock is fixed.
 */

const now = Date.parse("2026-10-08T12:00:00Z");
const day = formatDay;
const made = `Created ${formatExactTime("2026-09-01T00:00:00.000Z")}`;
const token = (id: string, fields: Partial<ApiToken>): ApiToken =>
  ({ id, name: id, createdAt: "2026-09-01T00:00:00.000Z", lastUsedAt: null, revokedAt: null, expiresAt: null, ...fields });

let tokens: ApiToken[];
let config: { status: number; body: unknown };
let created: ApiToken & { secret: string };
let admin: boolean;
let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let container: HostElement;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  tokens = [];
  admin = false;
  config = { status: 200, body: { rules: { "tokens.expiry": "never" } } };
  created = { ...token("t-new", { name: "Agent", expiresAt: "2026-11-07T12:00:00.000Z" }), secret: "dz_token_fixture-once" };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url === "/api/config") return Response.json(config.body, { status: config.status });
    if (url === "/api/account/tokens" && init.method === "POST") return Response.json(created, { status: 201 });
    if (url === "/api/account/tokens") return Response.json({ tokens });
    if (init.method === "DELETE") {
      tokens = tokens.map(one => url.endsWith(`/${one.id}`) ? { ...one, revokedAt: "2026-10-08T12:00:00.000Z" } : one);
      return Response.json({ revoked: true });
    }
    return Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });
  }));
  host = installDomHost();
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function settle() {
  for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}
async function open() {
  await act(async () => root.render(<TokensCard admin={admin} />));
  await settle();
}
/** Each listed token's name, meta line and whether it offers Revoke. */
const rows = () => container.querySelectorAll("li").map(item => [
  item.querySelector("strong")?.textContent, item.querySelector("span")?.textContent,
  item.querySelectorAll("button").some(button => button.textContent === "Revoke")]);
const notes = () => container.querySelectorAll("p").map(p => p.textContent);

describe("each token's expiry", () => {
  it("is in its meta line after when it was made and its use, Expired once passed and still revocable", async () => {
    tokens = [
      token("live", { lastUsedAt: "2026-10-01T09:00:00.000Z", expiresAt: "2026-11-07T12:00:00.000Z" }),
      token("unused", { expiresAt: "2026-10-08T12:00:01.000Z" }),
      token("forever", { lastUsedAt: "2026-10-02T09:00:00.000Z" }),
      token("expired", { lastUsedAt: "2026-09-02T09:00:00.000Z", expiresAt: "2026-10-08T12:00:00.000Z" }),
    ];
    await open();
    expect(rows()).toEqual([
      ["live", `${made} · Last used ${day("2026-10-01T09:00:00.000Z")} · Expires ${day("2026-11-07T12:00:00.000Z")}`, true],
      ["unused", `${made} · Never used · Expires ${day("2026-10-08T12:00:01.000Z")}`, true],
      ["forever", `${made} · Last used ${day("2026-10-02T09:00:00.000Z")}`, true],
      ["expired", `${made} · Expired ${day("2026-10-08T12:00:00.000Z")}`, true],
    ]);
  });

  it("shows on a token just created", async () => {
    await open();
    const label = container.querySelectorAll("label").find(element => element.textContent === "Token name")!;
    const input = container.querySelector(`[id="${label.getAttribute("for")}"]`)!;
    const key = Object.keys(input).find(name => name.startsWith("__reactProps$"))!;
    await act(async () => (input as unknown as Record<string, { onChange: (e: unknown) => void }>)[key].onChange({ target: { value: "Agent" } }));
    await act(async () => { container.querySelector("form")!.dispatchEvent(new HostEvent("submit", { bubbles: true, cancelable: true })); });
    await settle();
    expect(rows()).toEqual([["Agent", `${made} · Never used · Expires ${day("2026-11-07T12:00:00.000Z")}`, true]]);
  });
});

describe("two tokens of one name", () => {
  it("are told apart by when they were made", async () => {
    tokens = [token("a", { name: "twin", createdAt: "2026-10-08T09:30:00.000Z" }), token("b", { name: "twin", createdAt: "2026-10-08T09:41:00.000Z" })];
    await open();
    expect(rows()).toEqual(tokens.map(one => ["twin", `Created ${formatExactTime(one.createdAt)} · Never used`, true]));
    expect(new Set(rows().map(([, state]) => state)).size).toBe(2);
  });
});

describe("a revoked token", () => {
  it("says so where it was revoked, and is gone once the page is opened again", async () => {
    tokens = [token("kept", {}), token("old", {})];
    await open();
    const press = async (name: string) => {
      await act(async () => { host.document.querySelectorAll("button").find(each => (each.getAttribute("aria-label") ?? each.textContent) === name)!.click(); });
      await settle();
    };
    await press("Revoke old");
    await press("Revoke token");
    expect(rows()).toEqual([["kept", `${made} · Never used`, true], ["old", "Revoked", false]]);
    act(() => root.unmount());
    root = createRoot(container as unknown as Element);
    await open();
    expect(rows()).toEqual([["kept", `${made} · Never used`, true]]);
  });
});

describe("the line beside Create", () => {
  it.each([["30d", "30 days"], ["90d", "90 days"], ["1y", "1 year"]])("says how long a new token lasts under %s", async (expiry, words) => {
    config = { status: 200, body: { rules: { "tokens.expiry": expiry } } };
    await open();
    expect(notes()).toContain(`New tokens expire after ${words}.`);
  });

  it("says nothing under Never, and nothing while the runtime read is refused", async () => {
    await open();
    expect(container.textContent).not.toContain("New tokens expire");
    act(() => root.unmount());
    root = createRoot(container as unknown as Element);
    config = { status: 500, body: { error: { code: "internal", message: "Unavailable." } } };
    await open();
    expect(container.textContent).not.toContain("New tokens expire");
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(notes()).toContain("You have no tokens.");
  });
});

describe("who may create tokens", () => {
  const sentence = "Only admins can create tokens on this instance.";
  const control = (label: string) => {
    const field = container.querySelectorAll("label").find(element => element.textContent === label)!;
    return container.querySelector(`[id="${field.getAttribute("for")}"]`)!;
  };
  const create = () => container.querySelectorAll("button").find(button => button.textContent === "Create token")!;
  async function type(value: string) {
    const input = control("Token name");
    const key = Object.keys(input).find(name => name.startsWith("__reactProps$"))!;
    await act(async () => (input as unknown as Record<string, { onChange: (e: unknown) => void }>)[key].onChange({ target: { value } }));
  }

  it("draws a member's name and Create disabled with the one sentence under Admins only, and lists what they made", async () => {
    tokens = [token("earlier", { lastUsedAt: "2026-10-01T09:00:00.000Z", expiresAt: "2026-11-07T12:00:00.000Z" })];
    config = { status: 200, body: { rules: { "tokens.create": "admins", "tokens.expiry": "30d" } } };
    await open();
    expect(control("Token name").disabled).toBe(true);
    expect(create().disabled).toBe(true);
    expect(notes()).toContain(sentence);
    // One sentence beside the held action: the lifetime of a token they cannot make is not said.
    expect(container.textContent).not.toContain("New tokens expire");
    expect(rows()).toEqual([["earlier", `${made} · Last used ${day("2026-10-01T09:00:00.000Z")} · Expires ${day("2026-11-07T12:00:00.000Z")}`, true]]);
  });

  it("lets an admin create under Admins only, with no sentence", async () => {
    admin = true;
    config = { status: 200, body: { rules: { "tokens.create": "admins", "tokens.expiry": "30d" } } };
    await open();
    await type("Agent");
    expect(control("Token name").disabled).toBe(false);
    expect(create().disabled).toBe(false);
    expect(container.textContent).not.toContain(sentence);
    expect(notes()).toContain("New tokens expire after 30 days.");
  });

  it("lets a member create when no rule holds them back, and when the runtime read is refused", async () => {
    const answers = [{ status: 200, body: { rules: { "tokens.create": "everyone", "tokens.expiry": "never" } } },
      { status: 500, body: { error: { code: "internal", message: "Unavailable." } } }];
    for (const [index, answer] of answers.entries()) {
      if (index > 0) { act(() => root.unmount()); root = createRoot(container as unknown as Element); }
      config = answer;
      await open();
      await type("Agent");
      expect(control("Token name").disabled).toBe(false);
      expect(create().disabled).toBe(false);
      expect(container.textContent).not.toContain(sentence);
    }
  });
});
