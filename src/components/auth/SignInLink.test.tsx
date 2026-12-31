import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HostEvent, installDomHost, type HostElement } from "../testing/dom-host";
import { EntryScreen } from "./EntryScreen";
import { ASKING_MS, CHECKING_LINK, DEAD_LINK } from "./link-state";

/**
 * The page a sign-in link opens, mounted: it asks before it draws a form,
 * says that a dead link does not work, and takes another link in the same
 * tab for a new one. The server's answers are held back and given by hand.
 */

vi.mock("@/components/theme", () => ({
  ThemeProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  ThemeToggle: () => null,
}));

type Held = { url: string; body: Record<string, string>; answer: (response: Response) => Promise<void>; fail: () => Promise<void> };
let entry: () => Promise<Response>;
let held: Held[], replaced: string[];
let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>, container: HostElement;
let address: { origin: string; hash: string; replace: (href: string) => void };

beforeEach(() => {
  held = []; replaced = [];
  entry = async () => Response.json({ instanceName: "Atlas", signInMessage: "", lostPasswordContact: "", landingPage: "maps", passwordMin: 8, setupRequired: false });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal("fetch", vi.fn((url: string, init: RequestInit = {}) => url === "/api/auth/entry" ? entry() : new Promise<Response>((resolve, reject) => {
    held.push({ url, body: JSON.parse(String(init.body)),
      answer: async response => { await act(async () => resolve(response)); await settle(); },
      fail: async () => { await act(async () => reject(new TypeError("Failed to fetch"))); await settle(); } });
  })));
  host = installDomHost();
  address = { origin: "https://dezfil.example", hash: "#secret=first", replace: href => { replaced.push(href); } };
  Object.assign(host.window, { location: address });
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); vi.useRealTimers(); });

async function settle() { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); await new Promise(resolve => setImmediate(resolve)); }); }
async function open(strict = false) {
  await act(async () => root.render(strict ? <StrictMode><EntryScreen mode="redeem" /></StrictMode> : <EntryScreen mode="redeem" />));
  await settle();
}
async function paste(hash: string) {
  address.hash = hash;
  await act(async () => { host.window.dispatchEvent({ type: "hashchange" }); });
  await settle();
}
const usable = (value: boolean) => Response.json({ usable: value });
const refusal = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status });
const heading = () => container.querySelector("h1")!.textContent;
const said = () => container.querySelector('[role="status"]')!.textContent;
const field = () => container.querySelector('[id="entry-password"]');
const onward = () => container.querySelectorAll("a").map(link => [link.textContent, link.getAttribute("href")]);
const alert = () => container.querySelector('[role="alert"]')?.textContent;
async function type(text: string) {
  const input = field()!, key = Object.keys(input).find(name => name.startsWith("__reactProps$"))!;
  await act(async () => (input as unknown as Record<string, { onChange: (event: unknown) => void }>)[key].onChange({ target: { value: text } }));
}
async function submit() {
  await act(async () => { container.querySelector("form")!.dispatchEvent(new HostEvent("submit", { bubbles: true, cancelable: true })); });
  await settle();
}
const typed = () => {
  const input = field()!, key = Object.keys(input).find(name => name.startsWith("__reactProps$"))!;
  return (input as unknown as Record<string, { value: string }>)[key].value;
};
const DEAD_SAID = `${DEAD_LINK}It may have been used already, have expired, or been replaced by a newer one. Ask an admin for a new one.`;
function expectDead(words = DEAD_SAID) {
  expect(said()).toBe(words);
  expect(field()).toBeNull();
  expect(container.querySelectorAll("form")).toEqual([]);
  expect(onward()).toEqual([["Go to sign in", "/sign-in"]]);
}

it("draws no form before the answer, from the first paint", async () => {
  expect(renderToStaticMarkup(<EntryScreen mode="redeem" />)).not.toContain("<input");
  await open();
  expect(heading()).toBe(CHECKING_LINK);
  expect(field()).toBeNull();
  expect(onward()).toEqual([]);
  expect(held.map(({ url, body }) => [url, body])).toEqual([["/api/auth/link", { secret: "first" }]]);
});

it("shows the form of a link that works, says so in the same place, and spends the link that was asked about", async () => {
  await open();
  const place = container.querySelector('[role="status"]');
  await held[0].answer(usable(true));
  expect(said()).toBe("Choose your password");
  expect(container.querySelector('[role="status"]')).toBe(place);
  await type("paper cranes at sunrise");
  await submit();
  expect(held[1]).toMatchObject({ url: "/api/auth/redeem", body: { secret: "first", password: "paper cranes at sunrise" } });
  await held[1].answer(Response.json({ account: { id: "ada" } }));
  expect(replaced).toEqual(["https://dezfil.example/maps"]);
});

it("says whose account the password is for, by the address to sign in with, and forgets it with the link", async () => {
  await open();
  await held[0].answer(Response.json({ usable: true, email: "ada@example.test" }));
  expect(said()).toBe("Choose your passwordThis is the account of ada@example.test. Sign in with this address later.");
  await paste("#secret=second");
  expect(said()).toBe(CHECKING_LINK);
  await held[1].answer(usable(true));
  expect(said()).toBe("Choose your password");
});

it("says that a dead link does not work, in the place that a screen reader follows", async () => {
  await open();
  const place = container.querySelector('[role="status"]');
  await held[0].answer(usable(false));
  expectDead();
  expect(container.querySelector('[role="status"]')).toBe(place);
  expect(host.document.activeElement).toBeNull();
});

it.each(["", "#", "#secret=", "#ticket=head.body"])("takes the address part %j for no link, without asking", async hash => {
  address.hash = hash;
  await open();
  expectDead();
  expect(held).toEqual([]);
});

it("names the workspace's contact, and nobody else before it is known", async () => {
  let read!: (response: Response) => void;
  entry = () => new Promise(resolve => { read = resolve; });
  await open();
  await held[0].answer(usable(false));
  expectDead(`${DEAD_LINK}It may have been used already, have expired, or been replaced by a newer one.`);
  await act(async () => read(Response.json({ instanceName: "Atlas", lostPasswordContact: "the GIS team.", setupRequired: false })));
  await settle();
  expectDead(`${DEAD_LINK}It may have been used already, have expired, or been replaced by a newer one. Ask the GIS team for a new one.`);
});

it("says whom to ask also where the entry cannot be read, and shows no error over a dead link", async () => {
  entry = async () => refusal(500, "internal", "An unexpected server error occurred.");
  await open();
  await held[0].answer(usable(false));
  expectDead();
  expect(alert()).toBeUndefined();
});

it("shows the form as before when the question fails", async () => {
  await open();
  await held[0].fail();
  expect(heading()).toBe("Choose your password");
  expect(field()).not.toBeNull();
  expect(alert()).toBeUndefined();
});

it("shows the form when the question has no end, and keeps it when a no comes later", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await open();
  await act(async () => { await vi.advanceTimersByTimeAsync(ASKING_MS - 1); });
  expect(heading()).toBe(CHECKING_LINK);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  await settle();
  expect(heading()).toBe("Choose your password");
  await held[0].answer(usable(false));
  expect(field()).not.toBeNull();
});

it("shows the same page when the link dies between the question and the sending, with the focus on the way on", async () => {
  await open();
  await held[0].answer(usable(true));
  await type("paper cranes at sunrise");
  await submit();
  await held[1].answer(refusal(401, "invalid_link", "This sign-in link is unavailable."));
  expectDead();
  expect(alert()).toBeUndefined();
  expect(host.document.activeElement).toBe(container.querySelector("a"));
});

it("keeps the form and what was typed for every other refusal", async () => {
  await open();
  await held[0].answer(usable(true));
  await type("password");
  await submit();
  await held[1].answer(refusal(400, "weak_password", "This password is too common. Choose a different one."));
  expect(alert()).toContain("This password is too common.");
  expect(typed()).toBe("password");
});

it("asks about another link pasted into the tab, and starts its form empty", async () => {
  await open();
  await held[0].answer(usable(true));
  await type("typed for the first link");
  await paste("#secret=second");
  expect(heading()).toBe(CHECKING_LINK);
  expect(field()).toBeNull();
  expect(held.map(({ url, body }) => [url, body.secret])).toEqual([["/api/auth/link", "first"], ["/api/auth/link", "second"]]);
  await held[1].answer(usable(true));
  expect(typed()).toBe("");
  await type("paper cranes at sunrise");
  await submit();
  expect(held[2].body).toEqual({ secret: "second", password: "paper cranes at sunrise" });
});

it("lets a new link follow a dead one, whichever answer comes last", async () => {
  await open();
  await paste("#secret=second");
  await held[1].answer(usable(true));
  await held[0].answer(usable(false));
  expect(heading()).toBe("Choose your password");
  await paste("#secret=third");
  await paste("#secret=fourth");
  await held[3].answer(usable(false));
  await held[2].answer(usable(true));
  expectDead();
});

it.each([["dead", refusal(401, "invalid_link", "This sign-in link is unavailable.")], ["weak", refusal(400, "weak_password", "Choose a longer password.")]])("ignores what comes of an earlier link's form: %s", async (_what, late) => {
  await open();
  await held[0].answer(usable(true));
  await type("paper cranes at sunrise");
  await submit();
  await paste("#secret=second");
  await held[2].answer(usable(true));
  await held[1].answer(late);
  expect(heading()).toBe("Choose your password");
  expect(alert()).toBeUndefined();
  expect(container.querySelectorAll("button").find(button => button.textContent === "Set password")!.disabled).toBeFalsy();
});

it("counts its links on when React runs the page's effects twice", async () => {
  await open(true);
  expect(held.map(({ body }) => body.secret)).toEqual(["first", "first"]);
  expect(heading()).toBe(CHECKING_LINK);
  await held[1].answer(usable(false));
  await held[0].answer(usable(true));
  expectDead();
});
