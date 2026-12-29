import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PgConnection } from "@/lib/metadata/connections";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { ConnectionsLedger } from "./ConnectionsLedger";
import { NewConnectionScreen } from "./NewConnectionScreen";
import { ConnectionDetail } from "./ConnectionDetail";
import { PostgisPane } from "./PostgisPane";

/**
 * The connections page and the connection form under who may add
 * database connections. While the rule holds the person back, Add
 * connection is drawn disabled with the rule's one sentence; the new
 * connection form, on its page and in Add data, draws every field and
 * Test & save disabled beside it; and a saved connection's settings keep
 * its name, user name, password and SSL editable while its host, port,
 * database and pasted URL, which would point it elsewhere, are disabled.
 * With no rule holding them back, or no rule read, each draws as it
 * always has. The connections page is handed the sentence as it is served;
 * the others read the rule. Every read is a fake.
 */
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: push }), usePathname: () => "/connections" }));

const SENTENCE = "Only admins can add database connections on this instance.";
const saved: PgConnection = {
  id: "c1", name: "City", host: "db.example.test", port: 5432, database: "gis", username: "reader", ssl: true, sslVerify: false,
  createdAt: "2026-09-01T00:00:00.000Z", status: "connected", lastCheckedAt: "2026-10-01T00:00:00.000Z",
  lastCheckError: null, serverVersion: "PostgreSQL 16.4", postgisVersion: "3.4.3",
};

let rule: string | null;
let admin: boolean;
let connections: PgConnection[];
let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let container: HostElement;

beforeEach(() => {
  rule = "everyone";
  admin = false;
  connections = [];
  host = installDomHost();
  Object.assign(host.window, {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  });
  // next/link's intersection effect reads `self` for an idle callback, falling back to its timers.
  vi.stubGlobal("self", { setTimeout: globalThis.setTimeout.bind(globalThis), clearTimeout: globalThis.clearTimeout.bind(globalThis) });
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = String(input);
    if (url === "/api/config") {
      return rule === null ? Response.json({ error: { code: "internal", message: "Unavailable." } }, { status: 500 })
        : Response.json({ rules: { "connections.create": rule } });
    }
    if (url === "/api/account") return Response.json({ account: { id: "a1", isAdmin: admin } });
    if (url === "/api/connections/postgis") return Response.json(connections);
    if (url === "/api/connections/postgis/c1/snapshots") return Response.json({ snapshots: [] });
    return Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });
  }));
  container = host.document.body.appendChild(host.document.createElement("div"));
  root = createRoot(container as unknown as Element);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.document.body.removeChild(container);
  vi.unstubAllGlobals();
  host.uninstall();
});

async function mount(element: ReactElement) {
  await act(async () => root.render(element));
  for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}
const buttons = (text: string) => container.querySelectorAll("button").filter(element => element.textContent.trim() === text);
/** The heading's Add connection and the empty list's own. */
const adds = () => buttons("Add connection");
/** The form's input under its label's own words. */
const field = (label: string) => container.querySelectorAll("label").find(element => element.querySelector("span")?.textContent === label)?.querySelector("input");
const ssl = () => container.querySelectorAll("label").find(element => element.textContent === "Require SSL for this connection")!.querySelector("input")!;
const said = () => container.textContent.split(SENTENCE).length - 1;
async function type(input: HostElement, value: string) {
  const key = Object.keys(input).find(name => name.startsWith("__reactProps$"))!;
  await act(async () => (input as unknown as Record<string, { onChange: (e: unknown) => void }>)[key].onChange({ target: { value } }));
}

const NEW_FIELDS = ["Connection name", "Host", "Port", "Database", "Username", "Password"];

describe("who may add database connections", () => {
  describe("held back: a member under Admins only", () => {
    beforeEach(() => { rule = "admins"; });

    it("offers none to an empty list, and the sentence stands under the title", async () => {
      // From the first drawing on: nothing is offered and taken back.
      await act(async () => root.render(<ConnectionsLedger refusal={SENTENCE} />));
      expect([container.querySelector('a[href="/connections/new"]'), said()]).toEqual([null, 1]);
      await mount(<ConnectionsLedger refusal={SENTENCE} />);
      expect(container.querySelector('a[href="/connections/new"]')).toBeNull();
      const place = container.querySelector("[data-list-shows]")!;
      expect([place.getAttribute("data-list-shows"), place.querySelectorAll("button").length]).toEqual(["empty", 0]);
      expect(place.textContent).toContain("No connections yet");
      // The heading's button keeps its room, out of sight.
      expect(adds().map(add => [add.disabled, add.getAttribute("data-away")])).toEqual([[true, "true"]]);
      expect(said()).toBe(1);
    });

    it("keeps a listed connection's Test while Add connection is held", async () => {
      connections = [saved];
      await mount(<ConnectionsLedger refusal={SENTENCE} />);
      expect(adds().map(add => add.disabled)).toEqual([true]);
      expect(buttons("Test")[0].disabled).toBe(false);
      expect(said()).toBe(1);
    });

    it("draws the new connection form disabled with the sentence, on its page and in Add data", async () => {
      for (const [index, screen] of [<NewConnectionScreen key="page" />, <PostgisPane key="pane" onTableCreated={() => {}} />].entries()) {
        if (index > 0) { await act(async () => root.unmount()); root = createRoot(container as unknown as Element); }
        await mount(screen);
        for (const label of NEW_FIELDS) expect(field(label)!.disabled, label).toBe(true);
        expect(field("Paste a connection URL optional")!.disabled).toBe(true);
        expect(ssl().disabled).toBe(true);
        expect(buttons("Test & save connection")[0].disabled).toBe(true);
        expect(said()).toBe(1);
      }
    });

    it("keeps a saved connection's name, user, password and SSL and holds what points it elsewhere", async () => {
      connections = [saved];
      await mount(<ConnectionDetail id="c1" />);
      for (const label of ["Host", "Port", "Database"]) expect(field(label)!.disabled, label).toBe(true);
      expect(buttons("Paste a new connection URL")[0].disabled).toBe(true);
      for (const label of ["Connection name", "Username", "Password"]) expect(field(label)!.disabled, label).toBe(false);
      expect(ssl().disabled).toBe(false);
      await type(field("Connection name")!, "City archive");
      expect(buttons("Test & save changes")[0].disabled).toBe(false);
      expect(said()).toBe(1);
    });
  });

  for (const [value, who] of [["everyone", "a member"], ["admins", "an admin"], [null, "a member, the rule unread,"]] as const) {
    it(`draws as it always has for ${who} under ${value ?? "no rule"}`, async () => {
      rule = value;
      admin = who === "an admin";
      await mount(<ConnectionsLedger refusal={null} />);
      expect(container.querySelector('a[href="/connections/new"]')).not.toBeNull();
      expect(adds().map(add => add.disabled)).toEqual([false]);
      expect(said()).toBe(0);
      await act(async () => root.unmount());
      root = createRoot(container as unknown as Element);
      await mount(<NewConnectionScreen />);
      for (const label of NEW_FIELDS) expect(field(label)!.disabled, label).toBe(false);
      expect(field("Paste a connection URL optional")!.disabled).toBe(false);
      expect(said()).toBe(0);
      await act(async () => root.unmount());
      root = createRoot(container as unknown as Element);
      connections = [saved];
      await mount(<ConnectionDetail id="c1" />);
      for (const label of ["Host", "Port", "Database"]) expect(field(label)!.disabled, label).toBe(false);
      expect(buttons("Paste a new connection URL")[0].disabled).toBe(false);
      expect(said()).toBe(0);
      connections = [];
    });
  }
});

describe("Add data's PostGIS picker under who may add database connections", () => {
  it("draws New connection disabled with the sentence for a member under Admins only, its saved connections kept", async () => {
    rule = "admins";
    connections = [saved];
    await mount(<PostgisPane onTableCreated={() => {}} />);
    const add = buttons("New connection")[0];
    expect(add.disabled).toBe(true);
    expect(said()).toBe(1);
    await act(async () => add.click());
    expect(field("Host")).toBeUndefined();
    const row = container.querySelectorAll("button").find(element => element.textContent.includes("City"));
    expect(row?.disabled).toBe(false);
  });

  for (const [value, who] of [["everyone", "a member"], ["admins", "an admin"], [null, "a member, the rule unread,"]] as const) {
    it(`offers New connection to ${who} under ${value ?? "no rule"}`, async () => {
      rule = value;
      admin = who === "an admin";
      connections = [saved];
      await mount(<PostgisPane onTableCreated={() => {}} />);
      const add = buttons("New connection")[0];
      expect(add.disabled).toBe(false);
      expect(said()).toBe(0);
      await act(async () => add.click());
      expect(field("Host")!.disabled).toBe(false);
    });
  }
});

it("is one form in all three places: nothing on it says where it stands", async () => {
  const drawn: string[] = [];
  for (const [index, screen] of [<NewConnectionScreen key="page" />, <PostgisPane key="pane" onTableCreated={() => {}} />, <ConnectionDetail key="saved" id="c1" />].entries()) {
    if (index > 0) { await act(async () => root.unmount()); root = createRoot(container as unknown as Element); }
    connections = index === 2 ? [saved] : [];
    await mount(screen);
    const grid = field("Host")!.parentElement!.parentElement!.parentElement!;
    drawn.push(JSON.stringify([grid.parentElement, grid, ...grid.children].map((element) => [...element!.attributes])));
  }
  expect(new Set(drawn).size).toBe(1);
});

it("holds the protection a refused URL asks for, and sends nothing, in all three places", async () => {
  const URLS = ["postgres://u:secret@db.example.test/gis?channel_binding=require", "host=db.example.test dbname=gis user=u password=secret channel_binding=require"];
  for (const taken of URLS) for (const [index, screen] of [<NewConnectionScreen key="page" />, <PostgisPane key="pane" onTableCreated={() => {}} />, <ConnectionDetail key="saved" id="c1" />].entries()) {
    await act(async () => root.unmount());
    root = createRoot(container as unknown as Element);
    connections = index === 2 ? [saved] : [];
    await mount(screen);
    if (index === 2) await act(async () => buttons("Paste a new connection URL")[0].click());
    const url = field("Paste a connection URL optional")!;
    await type(url, taken);
    await type(field("Connection name")!, "City archive");
    await type(url, `${taken}${taken.startsWith("host") ? " " : "&"}sslmode=disable`);
    const check = container.querySelectorAll("label").find(element => element.textContent === "Check the server's certificate")!.querySelector("input")!;
    expect([ssl(), check].map(one => one.getAttribute("aria-disabled")), `place ${index}`).toEqual(["true", "true"]);
    vi.mocked(fetch).mockClear();
    const press = buttons(index === 2 ? "Test & save changes" : "Test & save connection")[0];
    expect(press.disabled).toBe(false);
    await act(async () => press.click());
    expect(vi.mocked(fetch).mock.calls).toEqual([]);
    expect(url.getAttribute("aria-invalid")).toBe("true");
    expect(host.document.activeElement).toBe(url);
  }
});
