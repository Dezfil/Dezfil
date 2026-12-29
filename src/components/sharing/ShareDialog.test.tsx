import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cssRules } from "../testing/css-rules";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { SignedIn } from "./signed-in";
import { PEOPLE_CHANGED_EVENT } from "./use-project-people";
import type { ProjectPersonWire } from "./people";
import { ShareDialog } from "./ShareDialog";

/**
 * The share dialog, one sheet, as Ada (the owner) opens it on Berlin
 * housing study, shared with Bo as Editor and Cy (deactivated) as Viewer:
 * the people field with the Viewer or Editor choice, what it gives, and
 * Add, the directory behind it with its miss line; the members with Ada
 * pinned first, a role menu with Make owner…, remove on hover, Cy's row
 * dimmed and marked; the hand-over revealed with what Ada gives up; the line
 * naming a dataset that refreshes through Ada's connection. Every change is
 * a call to the API; one that did not go through says what did not happen
 * first, then why.
 */

// The menus as inline lists, so their items can be pressed in the node host.
vi.mock("../ui/Menu", () => ({
  Menu: ({ children, label, triggerLabel, trigger }: { children: React.ReactNode; label: string; triggerLabel?: string; trigger: React.ReactNode }) => (
    <div data-menu={label}>
      <button type="button" aria-label={triggerLabel ?? label}>{trigger}</button>
      {children}
    </div>
  ),
  MenuItem: ({ children, onSelect }: { children: React.ReactNode; onSelect?: () => void }) => (
    <button type="button" role="menuitem" onClick={onSelect}>{children}</button>
  ),
  MenuLine: () => <span role="separator" />,
}));

const ada = { name: "Ada Okafor", sqlName: "ada" };
const person = (sqlName: string, name: string, role: ProjectPersonWire["role"], deactivated = false): ProjectPersonWire =>
  ({ sqlName, name, role, deactivated });

type Call = { url: string; method: string; body: unknown };
let calls: Call[];
let people: ProjectPersonWire[];
let directory: { name: string; sqlName: string; pictureVersion?: string }[];
let refuse: string | null;
/** People whose adding the server breaks over, before or after it stored. */
let breaksOver: Map<string, "before" | "after">;
let holdPeople: Promise<void> | null;
const answer = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let transferred: string | null;
let peopleChanged: number;
beforeEach(() => {
  calls = [];
  refuse = null;
  breaksOver = new Map();
  holdPeople = null;
  transferred = null;
  peopleChanged = 0;
  people = [person("ada", "Ada Okafor", "owner"), person("bo", "Bo Lindqvist", "editor"), person("cy", "Cy Marsh", "viewer", true)];
  directory = [{ name: "Eli Brandt", sqlName: "eli" }, { name: "Bo Lindqvist", sqlName: "bo" }];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url: input, method, body });
    if (input.startsWith("/api/accounts/search")) {
      const q = new URL(input, "http://x").searchParams.get("q")!.toLowerCase();
      return answer(200, { accounts: directory.filter((p) => p.name.toLowerCase().includes(q)) });
    }
    if (refuse && method !== "GET") {
      return refuse.startsWith("Only") ? answer(403, { error: { code: "forbidden", message: refuse } })
        : answer(400, { error: { code: "invalid_request", message: refuse } });
    }
    const m = /^\/api\/projects\/berlin\/people(?:\/(\w+))?$/.exec(input);
    if (m && method === "GET") {
      const now = people;
      await holdPeople;
      return answer(200, { people: now });
    }
    if (m && method === "PUT") {
      const breaks = breaksOver.get(m[1]);
      if (breaks === "before") return answer(500, { error: { code: "internal", message: "An unexpected server error occurred." } });
      const known = people.find((p) => p.sqlName === m[1]);
      people = known
        ? people.map((p) => (p.sqlName === m[1] ? { ...p, role: body.role } : p))
        : [...people, person(m[1], directory.find((p) => p.sqlName === m[1])!.name, body.role)];
      if (breaks === "after") throw new TypeError("Failed to fetch");
      return answer(200, { people });
    }
    if (m && method === "DELETE") {
      people = people.filter((p) => p.sqlName !== m[1]);
      return answer(200, { people });
    }
    if (input === "/api/projects/berlin/transfer") return answer(200, { id: "berlin", owner: { name: "Bo Lindqvist", sqlName: "bo" } });
    throw new Error(`unexpected ${method} ${input}`);
  }));
  host = installDomHost();
  host.window.addEventListener(PEOPLE_CHANGED_EVENT, () => { peopleChanged += 1; });
  const container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  vi.unstubAllGlobals();
});

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function open(tables: unknown[] = []) {
  await act(async () => {
    root.render(
      <SignedIn account={ada}>
        <ShareDialog projectId="berlin" projectName="Berlin housing study" counts={{ maps: 3, workflows: 1, datasets: 5 }}
          tables={tables as never} onClose={() => {}} onTransferred={(s) => { transferred = s; }} />
      </SignedIn>,
    );
  });
  await settle();
}
const doc = () => host.document;
const q = (selector: string) => doc().querySelector(selector);
const text = () => doc().body.textContent;
const button = (label: string) => doc().querySelectorAll("button").find((b) => b.getAttribute("aria-label") === label || b.textContent.trim() === label);
const click = (el: HostElement | null | undefined) => act(async () => { el!.click(); await new Promise((r) => setTimeout(r, 0)); });
/** React's own handler on a node: the node host fires no input events. */
function handler(el: HostElement, name: string) {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"))!;
  return (el as unknown as Record<string, Record<string, (e: unknown) => void>>)[key][name];
}
async function type(value: string) {
  const input = q('input[aria-label="Add people by name or email"]')!;
  await act(async () => handler(input, "onChange")({ target: { value } }));
  await wait(200);
}
async function key(name: string) {
  const input = q('input[aria-label="Add people by name or email"]')!;
  await act(async () => handler(input, "onKeyDown")({ key: name, preventDefault() {}, stopPropagation() {} }));
}

describe("the share dialog's faces", () => {
  const picture = (el: HostElement | null) => el?.querySelector("[data-face]")?.querySelector("img")?.getAttribute("src") ?? null;

  it("draws each person's picture where their initials stand: the members, the results and the person picked", async () => {
    people = [{ ...person("ada", "Ada Okafor", "owner"), pictureVersion: "a1" }, person("bo", "Bo Lindqvist", "editor"),
      { ...person("cy", "Cy Marsh", "viewer", true), pictureVersion: "c1" }];
    directory = [{ name: "Eli Brandt", sqlName: "eli", pictureVersion: "e1" }, { name: "Bo Lindqvist", sqlName: "bo" }];
    await open();
    expect(picture(q('[data-member="ada"]'))).toBe("/api/accounts/ada/picture?v=a1");
    expect(picture(q('[data-member="cy"]'))).toBe("/api/accounts/cy/picture?v=c1");
    expect(picture(q('[data-member="bo"]'))).toBeNull();
    expect(q('[data-member="bo"]')!.querySelector("[data-face]")?.textContent).toBe("BL");
    await type("b");
    expect(picture(q('[data-result="eli"]'))).toBe("/api/accounts/eli/picture?v=e1");
    expect(q('[data-result="eli"]')!.querySelector("[data-face]")?.textContent).toBe("EB");
    expect(picture(q('[data-result="bo"]'))).toBeNull();
    await click(q('[data-result="eli"]'));
    expect(picture(q('[data-picked="eli"]'))).toBe("/api/accounts/eli/picture?v=e1");
  });

  it("draws a deactivated member's initials in the muted ink, never faded, and fades their picture alone", async () => {
    people = [person("ada", "Ada Okafor", "owner"), { ...person("cy", "Cy Marsh", "viewer", true), pictureVersion: "c1" }];
    await open();
    const face = q('[data-member="cy"]')!.querySelector("[data-face]")!;
    expect(q('[data-member="cy"]')!.hasAttribute("data-off")).toBe(true);
    expect(face.className).toMatch(/avatar/);
    expect(face.querySelector("img")).toBeTruthy();
    const rules = cssRules("src/components/sharing/ShareDialog.module.css");
    const ink = rules.filter((rule) => rule.selector === ".row[data-off] .avatar");
    expect(ink.map((rule) => /(?<![-\w])color:\s*([^;]+);/.exec(rule.body)?.[1])).toEqual(["var(--fg-muted)"]);
    const faded = rules.filter((rule) => rule.selector.startsWith(".row[data-off]") && /opacity:/.test(rule.body));
    expect(faded.map((rule) => [rule.selector, /opacity:\s*([^;]+);/.exec(rule.body)?.[1]])).toEqual([['.row[data-off] .avatar[data-face="picture"] img', "0.5"]]);
  });
});

describe("the share dialog", () => {
  it("heads the sheet with the project and what people get", async () => {
    await open();
    expect(q('[role="dialog"]')?.getAttribute("aria-label")).toBe("Share Berlin housing study");
    expect(text()).toContain("People get everything in it: 3 maps, 1 workflow, 5 datasets.");
  });

  it("lists the owner first, marked as you, each person with their SQL name", async () => {
    await open();
    const rows = doc().querySelectorAll("[data-member]").map((r) => r.getAttribute("data-member"));
    expect(rows).toEqual(["ada", "bo", "cy"]);
    const own = q('[data-member="ada"]')!;
    expect(own.textContent).toContain("You");
    expect(own.textContent).toContain("ada");
    expect(own.querySelector('[aria-label="Remove Ada Okafor"]')).toBeNull();
    expect(q('[data-member="bo"]')!.textContent).toContain("bo");
  });

  it("dims and marks a deactivated member, keeps the role they held, and lets them be removed", async () => {
    await open();
    const cy = q('[data-member="cy"]')!;
    expect(cy.hasAttribute("data-off")).toBe(true);
    expect(cy.textContent).toContain("Deactivated");
    expect(cy.textContent).toContain("Viewer");
    expect(cy.querySelector("[data-menu]")).toBeNull();
    expect(cy.querySelector('[aria-label="Remove Cy Marsh"]')).toBeTruthy();
  });

  it("finds a person in the directory, marks one who already has access, and adds the one picked with the chosen role", async () => {
    await open();
    await type("b");
    expect(calls.some((c) => c.url === "/api/accounts/search?q=b")).toBe(true);
    const bo = q('[data-result="bo"]')!;
    expect(bo.disabled).toBe(true);
    expect(bo.textContent).toContain("Editor");
    await click(q('[data-result="eli"]'));
    expect(q('[data-picked="eli"]')).toBeTruthy();
    await click(button("Editor"));
    await click(button("Add"));
    expect(calls.filter((c) => c.method === "PUT")).toEqual([{ url: "/api/projects/berlin/people/eli", method: "PUT", body: { role: "editor" } }]);
    expect(q('[role="status"]')?.textContent).toBe("Added Eli Brandt as Editor.");
    expect(q('[data-member="eli"]')).toBeTruthy();
    expect(q('[data-picked="eli"]')).toBeNull();
    expect(peopleChanged).toBeGreaterThan(0);
  });

  it("picks with the keyboard and adds as Viewer by default", async () => {
    await open();
    await type("eli");
    await key("Enter");
    expect(q('[data-picked="eli"]')).toBeTruthy();
    await key("Enter");
    expect(calls.filter((c) => c.method === "PUT")[0]?.body).toEqual({ role: "viewer" });
  });

  it("says a miss in one sentence and where accounts come from", async () => {
    await open();
    await type("zed");
    expect(q("[data-share-miss]")?.textContent).toBe("No account with that name.An admin adds accounts on the Users page.");
    await type("zed@harbour.example");
    expect(q("[data-share-miss]")?.textContent).toContain("No account with that email.");
  });

  it("changes a member's role from the role menu", async () => {
    await open();
    const menu = q('[data-member="bo"]')!.querySelector("[data-menu]")!;
    expect(menu.querySelectorAll('[role="menuitem"]').map((i) => i.textContent)).toEqual(["Viewer", "Editor", "Make owner…"]);
    await click(menu.querySelectorAll('[role="menuitem"]')[0]);
    expect(calls.find((c) => c.method === "PUT")).toEqual({ url: "/api/projects/berlin/people/bo", method: "PUT", body: { role: "viewer" } });
    expect(q('[role="status"]')?.textContent).toBe("Bo Lindqvist is now a Viewer.");
  });

  it("removes a member, and Undo gives them back the role they held", async () => {
    await open();
    await click(button("Remove Bo Lindqvist"));
    expect(calls.find((c) => c.method === "DELETE")?.url).toBe("/api/projects/berlin/people/bo");
    expect(q('[data-member="bo"]')).toBeNull();
    expect(q('[role="status"]')?.textContent).toBe("Removed Bo Lindqvist.Undo");
    await click(button("Undo"));
    expect(calls.filter((c) => c.method === "PUT").at(-1)).toEqual({ url: "/api/projects/berlin/people/bo", method: "PUT", body: { role: "editor" } });
    expect(q('[data-member="bo"]')).toBeTruthy();
  });

  const makeOwner = (sqlName: string) =>
    click(q(`[data-member="${sqlName}"]`)!.querySelectorAll('[role="menuitem"]').find((i) => i.textContent === "Make owner…"));

  it("opens the hand-over from a person's menu alone: the owner's own row just says Owner", async () => {
    await open();
    expect(q("[data-hand-over]")).toBeNull();
    const own = q('[data-member="ada"]')!;
    expect(own.querySelector("[data-menu]")).toBeNull();
    expect(own.textContent).toContain("Owner");
    await makeOwner("bo");
    expect(q("[data-hand-over]")).toBeTruthy();
  });

  it("says what the new owner can do and what one gives up, and hands the project over", async () => {
    await open();
    await makeOwner("bo");
    const reveal = q("[data-hand-over]")!;
    expect(reveal.querySelector("p")?.textContent).toBe(
      "Bo can then share, rename and delete the project. You become an Editor, and only Bo can make you the owner again. Every item keeps its owner.",
    );
    // Only an active member can receive it.
    expect(reveal.querySelectorAll("option").map((o) => o.getAttribute("value"))).toEqual(["bo"]);
    expect(q("[data-hand-over-confirm]")!.textContent).toBe("Make Bo the owner");
    await click(q("[data-hand-over-confirm]"));
    expect(calls.find((c) => c.method === "POST")).toEqual({ url: "/api/projects/berlin/transfer", method: "POST", body: { to: "bo" } });
    expect(transferred).toBe("Bo Lindqvist owns Berlin housing study now.");
  });

  it("offers every active person, opens on the one whose menu was used, and follows the picker", async () => {
    people = [...people, person("dee", "Dee Nakamura", "viewer")];
    await open();
    await makeOwner("dee");
    const picker = () => q("[data-hand-over]")!.querySelector("select")!;
    expect(picker().querySelectorAll("option").map((o) => o.getAttribute("value"))).toEqual(["bo", "dee"]);
    expect(q("[data-hand-over-confirm]")!.textContent).toBe("Make Dee the owner");
    await act(async () => handler(picker(), "onChange")({ target: { value: "bo" } }));
    expect(q("[data-hand-over-confirm]")!.textContent).toBe("Make Bo the owner");
    await makeOwner("dee");
    expect(q("[data-hand-over-confirm]")!.textContent).toBe("Make Dee the owner");
  });

  it("takes the focus into the hand-over, and gives it back to the person's menu when it is put away", async () => {
    people = [...people, person("dee", "Dee Nakamura", "viewer")];
    await open();
    await makeOwner("bo");
    const picker = q("[data-hand-over]")!.querySelector("select")!;
    expect(doc().activeElement).toBe(picker);
    // Whoever is picked meanwhile, the menu that opened it is the way back.
    await act(async () => handler(picker, "onChange")({ target: { value: "dee" } }));
    await click(button("Cancel"));
    expect(q("[data-hand-over]")).toBeNull();
    expect(doc().activeElement).toBe(button("Bo Lindqvist, Editor"));
  });

  it("has no way to a hand-over while no active person could receive it", async () => {
    people = [person("ada", "Ada Okafor", "owner"), person("cy", "Cy Marsh", "viewer", true)];
    await open();
    expect(doc().querySelectorAll('[role="menuitem"]')).toHaveLength(0);
    expect(q('[data-member="ada"]')!.textContent).toContain("Owner");
  });

  it("says under the field what the picked role gives", async () => {
    await open();
    const allows = () => q("[data-role-allows]")!;
    expect(allows().textContent).toBe("Viewers can open everything here and change nothing. They can duplicate a map or workflow and work on their copy.");
    await click(button("Editor"));
    expect(allows().textContent).toBe(
      "Editors can change every map and workflow here, run the workflows and add their own work. They can’t publish or delete your work, or share the project.",
    );
    // Said to a screen reader as it changes.
    expect(allows().getAttribute("aria-live")).toBe("polite");
  });

  it("says that the people load, under their heading, until they are there", async () => {
    let release = () => {};
    holdPeople = new Promise((resolve) => { release = resolve; });
    await open();
    expect(text()).toContain("People with access");
    expect(q("[data-share-loading]")?.textContent).toBe("Loading people…");
    expect(q("[data-share-loading]")?.getAttribute("role")).toBe("status");
    release();
    await settle();
    expect(q("[data-share-loading]")).toBeNull();
    expect(doc().querySelectorAll("[data-member]")).toHaveLength(3);
  });

  it("keeps who was added while the people loaded: the older answer does not take them away", async () => {
    let release = () => {};
    holdPeople = new Promise((resolve) => { release = resolve; });
    await open();
    await type("eli");
    await click(q('[data-result="eli"]'));
    await click(button("Add"));
    expect(q('[data-member="eli"]')).toBeTruthy();
    release();
    await settle();
    expect(q('[data-member="eli"]')).toBeTruthy();
  });

  /** Pick each of these people, in this order. */
  async function pickAll(...names: string[]) {
    for (const name of names) {
      await type(name);
      await click(q(`[data-result="${name}"]`));
    }
  }
  const pickedNow = () => doc().querySelectorAll("[data-picked]").map((t) => t.getAttribute("data-picked"));

  it("tells several people apart by SQL name where only some could be added, and keeps the others in the field", async () => {
    // Two of one name: the first is added, over the second the server breaks.
    directory = [{ name: "Eli Brandt", sqlName: "eli" }, { name: "Eli Brandt", sqlName: "eli2" }, { name: "Mara Klein", sqlName: "mara" }];
    breaksOver.set("eli2", "before");
    await open();
    await type("eli");
    await click(q('[data-result="eli"]'));
    await type("eli");
    await click(q('[data-result="eli2"]'));
    await pickAll("mara");
    await click(button("Add"));
    expect(q('[role="status"]')?.textContent).toBe("Added Eli Brandt as Viewer.");
    expect(q('[role="alert"]')?.textContent).toBe("Eli Brandt and Mara Klein weren’t added. The server had a problem. Try again.");
    expect(pickedNow()).toEqual(["eli2", "mara"]);
    expect(q('[data-member="eli"]')).toBeTruthy();
    expect(q('[data-member="eli2"]')).toBeNull();
    // Mara was not tried after the server broke.
    expect(calls.some((c) => c.method === "PUT" && c.url.endsWith("/mara"))).toBe(false);
    // The next press tries the two that are left, and its outcome alone stands.
    breaksOver.clear();
    await click(button("Add"));
    expect(q('[role="alert"]')).toBeNull();
    expect(pickedNow()).toEqual([]);
  });

  it("goes on with the next person when the one before was stored though the answer got lost", async () => {
    directory = [{ name: "Eli Brandt", sqlName: "eli" }, { name: "Mara Klein", sqlName: "mara" }];
    breaksOver.set("eli", "after");
    await open();
    await pickAll("eli", "mara");
    await click(button("Add"));
    expect(q('[role="alert"]')).toBeNull();
    expect(q('[role="status"]')?.textContent).toBe("Added Eli Brandt and Mara Klein as Viewer.");
    expect(pickedNow()).toEqual([]);
  });

  it("says first who was not added, then the API's own sentence, and offers no reload while one still owns it", async () => {
    await open();
    refuse = "No active person has that SQL name.";
    await type("eli");
    await click(q('[data-result="eli"]'));
    await click(button("Add"));
    expect(q('[role="alert"]')?.textContent).toBe("Eli Brandt wasn’t added. No active person has that SQL name.");
    expect(q('[data-member="eli"]')).toBeNull();
    expect(pickedNow()).toEqual(["eli"]);
    expect(button("Reload the page")).toBeUndefined();
  });

  it("offers to reload the page once somebody else owns the project", async () => {
    await open();
    refuse = "Only Bo can change who this project is shared with.";
    await click(button("Remove Cy Marsh"));
    expect(q('[role="alert"]')?.textContent).toContain("Cy Marsh wasn’t removed. Only Bo can change who this project is shared with.");
    const reload = vi.fn();
    Object.assign(host.window, { location: { reload } });
    await click(button("Reload the page"));
    expect(reload).toHaveBeenCalledOnce();
  });

  it("names a dataset that refreshes through the owner's connection, once, and nothing otherwise", async () => {
    const roads = { name: "roads", owner: ada, source: "postgis", sourceParams: { connectionName: "city_gis" } };
    await open([roads]);
    expect(q("[data-connection-line]")?.textContent).toBe("roads refreshes from your city_gis connection. Only you can refresh it.");
    act(() => root.unmount());
    root = createRoot(doc().body.appendChild(doc().createElement("div")) as unknown as Element);
    await open([{ ...roads, source: "upload", sourceParams: null }]);
    expect(q("[data-connection-line]")).toBeNull();
  });
});
