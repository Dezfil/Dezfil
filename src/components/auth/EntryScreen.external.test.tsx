import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AcceptPage from "@/app/(entry)/accept/page";
import ArrivePage from "@/app/(entry)/arrive/page";
import SignInPage from "@/app/(entry)/sign-in/page";
import { requirePasswordSignIn } from "@/lib/auth/external-sign-in/refusal";
import { HostElement, installDomHost } from "../testing/dom-host";
import { EntryScreen, LINKS_UNAVAILABLE } from "./EntryScreen";
import { CHECKING_LINK, DEAD_LINK } from "./link-state";

/**
 * The entry screen on an instance with a sign-in service: the instance's
 * message, one action that leaves by a plain form post, no field and no
 * lost-password line, from the first paint. With the mode off the pages draw
 * today's screens, and the arrival page sends the browser to sign-in.
 */

const mode = vi.hoisted(() => ({ enabled: true }));
vi.mock("@/lib/auth/external-sign-in/config", () => ({ externalSignIn: () => ({ enabled: mode.enabled }) }));
// Only a browser that reads the page makes and runs a script.
vi.mock("./no-typed-text", () => ({ NoTypedText: () => null }));
vi.mock("@/components/theme", () => ({
  ThemeProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  ThemeToggle: () => null,
}));

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let container: HostElement;
let replaced: string[];
beforeEach(() => {
  mode.enabled = true; replaced = [];
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ instanceName: "Atlas", signInMessage: "Use your work account.", lostPasswordContact: "the GIS team", landingPage: "home", setupRequired: false, passwordMin: 8 })));
  host = installDomHost();
  Object.assign(host.window, { location: { origin: "https://dezfil.example", hash: "#secret=once", replace: (href: string) => { replaced.push(href); } } });
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  vi.unstubAllGlobals();
});
const signInPage = (search: { go?: string | string[] } = {}) => SignInPage({ searchParams: Promise.resolve(search) });
async function open(element: React.ReactElement) {
  await act(async () => root.render(element));
  for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}

describe("the entry screen in the mode", () => {
  it("shows the instance's message and one action, with no field and no lost-password line", async () => {
    await open(<EntryScreen mode="external" />);
    expect(container.querySelector("h1")?.textContent).toBe("Sign in");
    expect(container.textContent).toContain("Use your work account.");
    expect(container.textContent).toContain("Atlas");
    expect(container.querySelectorAll("input")).toEqual([]);
    expect(container.textContent).not.toContain("Forgot your password?");
    expect(container.querySelectorAll("button").map(button => button.textContent)).toEqual(["Continue to sign in"]);
    expect(replaced).toEqual([]);
  });

  it("starts by a plain form post to the start operation, which the browser follows to the service", async () => {
    await open(<EntryScreen mode="external" />);
    const form = container.querySelector("form")!;
    expect(form.getAttribute("method")).toBe("post");
    expect(form.getAttribute("action")).toBe("/api/auth/external/start");
    expect(container.querySelector("button")!.getAttribute("type")).toBe("submit");
  });

  it("keeps its one action when the entry read fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { code: "internal", message: "Unavailable." } }, { status: 500 })));
    await open(<EntryScreen mode="external" />);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Unavailable.");
    expect(container.querySelector("button")!.disabled).toBeFalsy();
  });
});

describe("the sign-in page a person is sent to from the sign-in service", () => {
  let addresses: string[], submitted: string[], shown: (() => void) | undefined;
  beforeEach(() => {
    addresses = []; submitted = [];
    const kept = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } });
    Object.assign(host.window, { location: { origin: "https://dezfil.example", pathname: "/sign-in", hash: "" }, top: host.window, self: host.window, history: { state: null, replaceState: (_state: unknown, _title: string, url: string) => { addresses.push(url); } } });
    Object.assign(HostElement.prototype, { submit(this: HostElement) { submitted.push(`${this.getAttribute("method")} ${this.getAttribute("action")} after ${addresses.join()}`); } });
    const listen = host.window.addEventListener.bind(host.window);
    host.window.addEventListener = ((name: string, listener: (event: unknown) => void) => {
      if (name === "pageshow") shown = () => listener({ persisted: true }); else listen(name, listener as never);
    }) as never;
  });
  afterEach(() => { delete (HostElement.prototype as unknown as { submit?: unknown }).submit; vi.useRealTimers(); });
  const buttons = () => container.querySelectorAll("button").map(button => button.textContent);

  it("goes straight on, the mark out of the address first, and offers no button", async () => {
    await open(await signInPage({ go: "home" }));
    expect(submitted).toEqual(["post /api/auth/external/start after /sign-in"]);
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Signing you in…");
    expect(buttons()).toEqual([]);
    expect(container.querySelectorAll("input")).toEqual([]);
  });

  it("shows the page with its button on the way back, and stays there", async () => {
    await open(await signInPage({ go: "home" }));
    await act(async () => shown!());
    expect(buttons()).toEqual(["Continue to sign in"]);
    expect(submitted).toHaveLength(1);
  });

  it("goes on once, also where the service sends the mark back again and again", async () => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    const arrive = async () => {
      await act(async () => root.render(null));
      await act(async () => root.render(await signInPage({ go: "home" })));
    };
    await arrive(); await arrive(); await arrive();
    expect(submitted).toHaveLength(1);
    expect(buttons()).toEqual(["Continue to sign in"]);
    // A person who opens the instance once more later goes straight in again.
    vi.setSystemTime(1_800_000_031_000);
    await arrive();
    expect(submitted).toHaveLength(2);
  });

  it("stays with its button where the browser keeps nothing", async () => {
    vi.stubGlobal("sessionStorage", { getItem() { throw new DOMException("Denied", "SecurityError"); } });
    await open(await signInPage({ go: "home" }));
    expect(submitted).toEqual([]);
    expect(buttons()).toEqual(["Continue to sign in"]);
  });

  it("offers the button once the service takes too long", async () => {
    vi.useFakeTimers();
    await act(async () => root.render(await signInPage({ go: "home" })));
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(buttons()).toEqual(["Continue to sign in"]);
    expect(submitted).toHaveLength(1);
  });

  it("goes nowhere by itself inside another page", async () => {
    Object.assign(host.window, { top: {} });
    await open(await signInPage({ go: "home" }));
    expect(submitted).toEqual([]);
    expect(buttons()).toEqual(["Continue to sign in"]);
  });

  it.each([[{}], [{ go: "elsewhere" }], [{ go: ["home", "home"] }], [{ go: "https://elsewhere.example" }]])("stays with its button for %j", async (search) => {
    await open(await signInPage(search));
    expect(submitted).toEqual([]);
    expect(buttons()).toEqual(["Continue to sign in"]);
  });

  it("is the password page on an instance with passwords of its own", async () => {
    mode.enabled = false;
    expect(renderToStaticMarkup(await signInPage({ go: "home" }))).toContain('type="password"');
  });
});

describe("the entry pages", () => {
  it("draw no field in the first paint of the sign-in page with the mode on, and the password form with it off", async () => {
    const on = renderToStaticMarkup(await signInPage());
    expect(on).not.toContain("<input");
    expect(on).toContain('action="/api/auth/external/start"');
    expect(on).toContain("Continue to sign in");
    mode.enabled = false;
    const off = renderToStaticMarkup(await signInPage());
    expect(off).toContain('type="password"');
    expect(off).not.toContain("/api/auth/external/start");
  });

  it("tell an opened link it is unavailable, in the server's own sentence, before anyone types a password", () => {
    let refused = "";
    try { requirePasswordSignIn(); } catch (error) { refused = (error as Error).message; }
    expect(LINKS_UNAVAILABLE).toBe(refused);
    const on = renderToStaticMarkup(AcceptPage());
    expect(on).toContain(LINKS_UNAVAILABLE);
    expect(on).not.toContain("<input");
    mode.enabled = false;
    const off = renderToStaticMarkup(AcceptPage());
    expect(off).toContain(CHECKING_LINK);
    expect(off).not.toContain("<input");
    expect(off).not.toContain(LINKS_UNAVAILABLE);
  });

  it("ask nothing about an opened link with the mode on", async () => {
    await open(AcceptPage());
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual(["/api/auth/entry"]);
    expect(container.querySelector("h1")?.textContent).toBe("Sign in");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(LINKS_UNAVAILABLE);
    expect(container.textContent).not.toContain(DEAD_LINK);
  });

  it("send the arrival address to sign-in when the mode is off, and draw the arrival when it is on", () => {
    expect(renderToStaticMarkup(ArrivePage())).toContain("Signing you in");
    mode.enabled = false;
    expect(() => ArrivePage()).toThrow(/NEXT_REDIRECT/);
  });
});
