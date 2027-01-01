import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOSTILE_ADDRESSES } from "../../../test-support/hostile-addresses";
import { HostEvent, installDomHost, type HostElement } from "../testing/dom-host";
import { NOT_CREATED } from "./EntryForm";
import { EntryScreen } from "./EntryScreen";
import { RESET_PASSWORD_COMMAND } from "./LostPassword";

/**
 * The entry screen with what an admin set for it: the sign-in page's
 * message drawn as text, the lost-password line from the contact, and
 * the page a person lands on after signing in, creating the first account
 * or redeeming an invitation, whose link works here. The entry read, the
 * link's question and the entry forms are fakes; the browser's address is a
 * recorded replace.
 */

vi.mock("@/components/theme", () => ({
  ThemeProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  ThemeToggle: () => null,
}));

interface Entry { instanceName: string | null; signInMessage: string; lostPasswordContact: string; landingPage: string; passwordMin?: number; setupRequired: boolean }
let entry: Entry;
let posted: { url: string; body: unknown }[];
let replaced: string[];
let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let container: HostElement;

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); }, clear: () => values.clear(),
    key: (index: number) => [...values.keys()][index] ?? null, get length() { return values.size; },
  };
}

beforeEach(() => {
  entry = { instanceName: "Atlas", signInMessage: "", lostPasswordContact: "", landingPage: "home", passwordMin: 8, setupRequired: false };
  posted = []; replaced = [];
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url === "/api/auth/entry") return Response.json(entry);
    if (url === "/api/auth/link") return Response.json({ usable: true });
    posted.push({ url, body: JSON.parse(String(init.body)) });
    return Response.json({ account: { id: "ada" } });
  }));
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

async function settle() {
  for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}
async function open(mode: "setup" | "sign-in" | "redeem") {
  await act(async () => root.render(<EntryScreen mode={mode} />));
  await settle();
}
describe("on a phone", () => {
  const sized = (clientWidth: number, clientHeight: number) => Object.assign(host.document.documentElement, { clientWidth, clientHeight });
  it.each(["setup", "sign-in", "redeem"] as const)("gives the controls of %s a finger's size, and a wide window none of it", async (mode) => {
    entry = { ...entry, setupRequired: mode === "setup" };
    sized(390, 844);
    await open(mode);
    expect(host.document.body.getAttribute("data-phone-page")).toBe("beside");
    act(() => root.unmount());
    expect(host.document.body.hasAttribute("data-phone-page")).toBe(false);
    root = createRoot(container as unknown as Element);
    sized(1280, 720);
    await open(mode);
    expect(host.document.body.hasAttribute("data-phone-page")).toBe(false);
  });
});

async function type(label: string, text: string) {
  const tag = container.querySelectorAll("label").find(element => element.textContent === label)!;
  const input = (tag.getAttribute("for") ? container.querySelector(`[id="${tag.getAttribute("for")}"]`) : tag.querySelector("input"))!;
  const key = Object.keys(input).find(name => name.startsWith("__reactProps$"))!;
  await act(async () => (input as unknown as Record<string, { onChange: (e: unknown) => void }>)[key].onChange({ target: { value: text } }));
}
async function submit() {
  await act(async () => { container.querySelector("form")!.dispatchEvent(new HostEvent("submit", { bubbles: true, cancelable: true })); });
  await settle();
}
const heading = () => container.querySelector("h1")!.parentElement!;
const lines = () => container.querySelectorAll("p").map(p => p.textContent);

describe("the sign-in page", () => {
  it("keeps the photograph's pane to the wordmark, the instance's name and the subtitle", async () => {
    await open("sign-in");
    expect(container.querySelector("aside")!.textContent).toBe("DezfilAtlasMaps, data and SQL on this instance.");
  });

  it("shows a stored message under its heading as literal text, markup and all", async () => {
    entry.signInMessage = "<img src=x onerror=alert(1)> Use your <b>work</b> email.\nNew here? Ask the GIS team.";
    await open("sign-in");
    expect(heading().querySelectorAll("p").map(p => p.textContent)).toEqual([entry.signInMessage]);
    expect(container.querySelectorAll("img")).toEqual([]);
    expect(container.querySelectorAll("b")).toEqual([]);
  });

  it("shows no message when none is stored", async () => {
    await open("sign-in");
    expect(heading().querySelectorAll("p")).toEqual([]);
  });

  it("names the contact in the forgot line, its trailing period dropped, or keeps the shipped line", async () => {
    await open("sign-in");
    expect(lines()).toContain("Forgot your password? An admin can reset it.");
    act(() => root.unmount());
    root = createRoot(container as unknown as Element);
    entry.lostPasswordContact = "the GIS team at gis@example.org.";
    await open("sign-in");
    expect(lines()).toContain("Forgot your password? Ask the GIS team at gis@example.org.");
    expect(lines()).not.toContain("Forgot your password? An admin can reset it.");
  });

  it("lands on the stored landing page after signing in", async () => {
    entry.landingPage = "maps";
    await open("sign-in");
    await type("Email", "ada@example.test");
    await type("Password", "paper cranes at sunrise");
    await submit();
    expect(posted.map(post => post.url)).toEqual(["/api/auth/sign-in"]);
    expect(replaced).toEqual(["https://dezfil.example/maps"]);
  });

  it("asks for what is still empty, and sends nothing", async () => {
    await open("sign-in");
    const said = () => container.querySelector('[role="alert"]')?.textContent;
    await submit();
    expect(said()).toContain("Enter your email and your password.");
    await type("Password", "paper cranes at sunrise");
    await submit();
    expect(said()).toContain("Enter your email.");
    await type("Email", "  ");
    await submit();
    expect(said()).toContain("Enter your email.");
    await type("Email", "ada@example.test"); await type("Password", "");
    await submit();
    expect(said()).toContain("Enter your password.");
    expect(posted).toEqual([]);
    // A password can be spaces: whether it is right is for the server to say.
    await type("Password", "   ");
    await submit();
    expect(posted).toEqual([{ url: "/api/auth/sign-in", body: { email: "ada@example.test", password: "   " } }]);
    expect(said()).toBeUndefined();
  });

  it("says that a busy server took no password, in words of its own", async () => {
    const answered = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => init?.method === "POST" ? new Response("<html></html>", { status: 503 }) : answered(url, init));
    await open("sign-in");
    await type("Email", "ada@example.test");
    await type("Password", "paper cranes at sunrise");
    await submit();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("The server is busy. Try again in a moment.");
    expect(replaced).toEqual([]);
  });

  it("lands Home for a landing value it does not know, never using the value as an address", async () => {
    entry.landingPage = "//elsewhere.example/steal";
    await open("sign-in");
    await type("Email", "ada@example.test");
    await type("Password", "paper cranes at sunrise");
    await submit();
    expect(replaced).toEqual(["https://dezfil.example/"]);
  });
});

describe("the page asked for before signing in", () => {
  const carry = (search: string, hash = "") => { Object.assign(window.location, { search, hash }); };
  async function enter(mode: "setup" | "sign-in" | "redeem") {
    replaced = [];
    act(() => root.unmount());
    root = createRoot(container as unknown as Element);
    await open(mode);
    if (mode !== "redeem") await type("Email", "ada@example.test");
    await type("Password", "paper cranes at sunrise");
    await submit();
    return replaced;
  }
  beforeEach(() => { entry.landingPage = "projects"; });

  it("opens with its parameters, and not the landing page", async () => {
    for (const page of ["/data", "/maps/5f0c?layer=a%20b&layer=c", "/settings/tokens"]) {
      carry(`?next=${encodeURIComponent(page)}`);
      expect(await enter("sign-in")).toEqual([`https://dezfil.example${page}`]);
    }
  });

  it("opens at the place behind the #, which the browser keeps on the way to the sign-in page", async () => {
    carry(`?next=${encodeURIComponent("/settings/system")}`, "#sys-renderer");
    expect(await enter("sign-in")).toEqual(["https://dezfil.example/settings/system#sys-renderer"]);
    // It belongs to the page asked for: the landing page has no such place.
    carry("", "#sys-renderer");
    expect(await enter("sign-in")).toEqual(["https://dezfil.example/projects"]);
  });

  it("stays on the page that was asked for, whatever stands behind the #", async () => {
    for (const hash of ["#", "##", "#//elsewhere.example", "#/\\elsewhere.example", "#https://elsewhere.example/", "#@elsewhere.example", "#javascript:alert(1)", "#/../../api/maps", "#?next=//elsewhere.example", "#\r\nSet-Cookie: a=b", "#\t//elsewhere.example", "#%2F%2Felsewhere.example", "#%0d%0a", "#<script>alert(1)</script>", `#${"a".repeat(5_000)}`]) {
      carry("?next=/maps/5f0c%3Flayer%3Da", hash);
      const [address, ...more] = await enter("sign-in"), read = new URL(address);
      expect(more).toEqual([]);
      expect([read.origin, read.username, read.pathname, read.search], hash).toEqual(["https://dezfil.example", "", "/maps/5f0c", "?layer=a"]);
      expect(address.split("#")[0]).toBe("https://dezfil.example/maps/5f0c?layer=a");
    }
  });

  it("gives way to the landing page where the address names none", async () => {
    for (const search of ["", "?next=", "?next=/data&next=/maps", "?other=/data"]) {
      carry(search);
      expect(await enter("sign-in"), search).toEqual(["https://dezfil.example/projects"]);
    }
  });

  it("gives way to the landing page for every address that leads elsewhere", async () => {
    for (const address of HOSTILE_ADDRESSES) {
      carry(`?next=${encodeURIComponent(address)}`);
      expect(await enter("sign-in"), address).toEqual(["https://dezfil.example/projects"]);
    }
  });

  it("is the sign-in page's alone: the first account and an invitation land where the settings say", async () => {
    carry("?next=%2Fdata", "#secret=once");
    entry = { ...entry, setupRequired: true };
    expect(await enter("setup")).toEqual(["https://dezfil.example/projects"]);
    entry = { ...entry, setupRequired: false };
    expect(await enter("redeem")).toEqual(["https://dezfil.example/projects"]);
  });
});

describe("the shortest password", () => {
  it("is named on the invitation page as the entry read gives it", async () => {
    entry = { ...entry, passwordMin: 12 };
    await open("redeem");
    expect(lines()).toContain("At least 12 characters.");
    expect(container.textContent).not.toContain("At least 8 characters.");
  });

  it("is named on the first-account page as the entry read gives it, and never on the sign-in page", async () => {
    entry = { ...entry, setupRequired: true, passwordMin: 8 };
    await open("setup");
    expect(lines()).toContain("At least 8 characters.");
    act(() => root.unmount());
    root = createRoot(container as unknown as Element);
    entry = { ...entry, setupRequired: false, passwordMin: 12 };
    await open("sign-in");
    expect(container.textContent).not.toMatch(/At least \d+ characters/);
  });
});

describe("with the landing page left at its default", () => {
  // The entry read answers the setting's default, Home, while nobody has
  // chosen another page; each way in lands there.
  it("lands Home after signing in", async () => {
    await open("sign-in");
    await type("Email", "ada@example.test");
    await type("Password", "paper cranes at sunrise");
    await submit();
    expect(posted.map(post => post.url)).toEqual(["/api/auth/sign-in"]);
    expect(replaced).toEqual(["https://dezfil.example/"]);
  });

  it("lands Home once the first account is made", async () => {
    entry = { ...entry, setupRequired: true };
    await open("setup");
    await type("Name", "Ada");
    await type("Email", "ada@example.test");
    await type("Password", "paper cranes at sunrise");
    await submit();
    expect(posted.map(post => post.url)).toEqual(["/api/auth/setup"]);
    expect(replaced).toEqual(["https://dezfil.example/"]);
  });

  it("lands Home once an invitation is redeemed", async () => {
    await open("redeem");
    await type("Password", "paper cranes at sunrise");
    await submit();
    expect(posted.map(post => post.url)).toEqual(["/api/auth/redeem"]);
    expect(replaced).toEqual(["https://dezfil.example/"]);
  });
});

describe("the first-account and invitation pages", () => {
  it("show no message and no forgot line, and land on the stored page once done", async () => {
    entry = { ...entry, setupRequired: true, signInMessage: "Use your work email.", lostPasswordContact: "the GIS team", landingPage: "projects" };
    await open("setup");
    expect(container.textContent).not.toContain("Use your work email.");
    expect(container.textContent).not.toContain("Forgot your password?");
    await type("Name", "Ada");
    await type("Email", "ada@example.test");
    await type("Password", "paper cranes at sunrise");
    await submit();
    expect(posted.map(post => post.url)).toEqual(["/api/auth/setup"]);
    expect(replaced).toEqual(["https://dezfil.example/projects"]);
  });

  it("land a redeemed invitation on the stored page, signed in or not", async () => {
    entry = { ...entry, signInMessage: "Use your work email.", landingPage: "sql" };
    await open("redeem");
    expect(container.textContent).not.toContain("Use your work email.");
    await type("Password", "paper cranes at sunrise");
    await submit();
    expect(posted).toEqual([{ url: "/api/auth/redeem", body: { secret: "once", password: "paper cranes at sunrise" } }]);
    expect(replaced).toEqual(["https://dezfil.example/sql"]);
  });
});

describe("the admin's way back in, under the sign-in button", () => {
  const reveal = () => container.querySelectorAll("button").find(button => button.textContent?.trim() === "Are you the admin?");
  const button = (label: string) => container.querySelectorAll("button").find(element => element.textContent?.trim() === label)!;
  async function click(element: HostElement) {
    await act(async () => { element.dispatchEvent(new HostEvent("click", { bubbles: true, cancelable: true })); });
    await settle();
  }

  it("is one closed line under the forgot line, and opens to the command and the steps for other installs", async () => {
    await open("sign-in");
    const toggle = reveal()!;
    expect(lines().map(line => line.trim())).toEqual(["Forgot your password? An admin can reset it.", "Are you the admin?"]);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(container.textContent).not.toContain(RESET_PASSWORD_COMMAND);
    await click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const panel = container.querySelector(`[id="${toggle.getAttribute("aria-controls")}"]`)!;
    expect(panel.querySelector("code")!.textContent).toBe("docker exec -it dezfil reset-password");
    expect(panel.querySelectorAll("p").map(p => p.textContent.trim())).toEqual([
      "Run this where Dezfil is installed. It prints a link to choose a new password. Your maps and data stay.",
      "Installed another way? See the steps",
    ]);
    const link = panel.querySelector("a")!;
    expect(link.getAttribute("href")).toBe("https://dezfil.io/docs/self-host/users/#recover-the-admin-account");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noreferrer");
    await click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(container.textContent).not.toContain(RESET_PASSWORD_COMMAND);
  });

  it("stays under a named contact, because a locked-out admin has nobody to ask", async () => {
    entry.lostPasswordContact = "the GIS team";
    await open("sign-in");
    expect(lines().map(line => line.trim())).toEqual(["Forgot your password? Ask the GIS team.", "Are you the admin?"]);
  });

  it("is not on the first-account or invitation pages", async () => {
    entry = { ...entry, setupRequired: true };
    await open("setup");
    expect(reveal()).toBeUndefined();
    act(() => root.unmount());
    root = createRoot(container as unknown as Element);
    entry = { ...entry, setupRequired: false };
    await open("redeem");
    expect(reveal()).toBeUndefined();
  });

  it("copies the command, or says to select it when the browser refuses", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await open("sign-in");
    await click(reveal()!);
    await click(button("Copy"));
    expect(writeText.mock.calls).toEqual([[RESET_PASSWORD_COMMAND]]);
    expect(button("Copied")).toBeTruthy();
    act(() => root.unmount());
    root = createRoot(container as unknown as Element);
    writeText.mockRejectedValueOnce(new Error("refused"));
    await open("sign-in");
    await click(reveal()!);
    await click(button("Copy"));
    expect(container.textContent).toContain("The command could not be copied. Select it and copy it manually.");
  });
});

describe("a refusal at the door", () => {
  let refusal: { status: number; error?: Record<string, unknown>; page?: string };
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url === "/api/auth/entry" ? Response.json(entry) : refusal.page ? new Response(refusal.page, { status: refusal.status, headers: { "content-type": "text/html" } }) : Response.json({ error: refusal.error }, { status: refusal.status })));
  });
  const alert = () => container.querySelector('[role="alert"]')?.textContent;

  it("says that the first account was not made when the server failed", async () => {
    entry = { ...entry, setupRequired: true };
    refusal = { status: 500, error: { code: "internal", message: "An unexpected server error occurred." } };
    await open("setup");
    await submit();
    expect(alert()).toContain("The account wasn't created. Try again. If it fails again, the server's log says why.");
    expect(replaced).toEqual([]);
  });

  it("keeps the server's own words for every other refusal", async () => {
    entry = { ...entry, setupRequired: true };
    refusal = { status: 400, error: { code: "weak_password", message: "Choose a longer password." } };
    await open("setup");
    await submit();
    expect(alert()).toContain("Choose a longer password.");
    entry = { ...entry, setupRequired: false };
    refusal = { status: 500, error: { code: "internal", message: "An unexpected server error occurred." } };
    await open("sign-in");
    await type("Email", "ada@example.test");
    await type("Password", "paper cranes at sunrise");
    await submit();
    expect(alert()).toContain("An unexpected server error occurred.");
  });

  it("does not say the account wasn't created when nobody knows: a proxy's page is no answer of the server's", async () => {
    entry = { ...entry, setupRequired: true };
    refusal = { status: 504, page: "<html>Gateway Time-out</html>" };
    await open("setup");
    await submit();
    expect(alert()).toBeTruthy();
    expect(alert()).not.toContain(NOT_CREATED);
  });

  it("never names a time to come back that is still too early", async () => {
    refusal = { status: 429, error: { code: "rate_limited", message: "Too many attempts.", retryAt: new Date(2026, 11, 28, 17, 3, 17).toISOString() } };
    await open("sign-in");
    await type("Email", "ada@example.test");
    await type("Password", "paper cranes at sunrise");
    await submit();
    expect(alert()).toContain("Too many sign-in attempts. Try again at 17:04.");
  });
});
