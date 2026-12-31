import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AttributionLine } from "@/lib/basemap";
import { defaultLook } from "@/lib/look";
import type { TableListing } from "./api";
import { TableCard } from "./data-cards";
import { OtherTabsLook } from "./look/OtherTabsLook";
import { SignedIn } from "./sharing/signed-in";
import { TablePicturesCredit, TablePicturesShown } from "./table-pictures-shown";
import { AGAIN_MS, FRESH_MS, IN_VIEW_MS } from "./table-picture-ask";
import { HostEvent, installDomHost, type HostElement } from "./testing/dom-host";
import { otherTabs } from "./testing/other-tabs";

/**
 * The card of a table on the Data page, for somebody with small maps and for
 * everybody else. Without them it is the card it always was, and nothing is
 * asked of the server. With them its picture is asked for once it is on the
 * screen, and the drawing stands wherever there is none.
 */
vi.mock("./ExportMenu", () => ({ ExportMenu: () => null }));
const look = vi.hoisted(() => ({ theme: "light" as "light" | "dark" }));
vi.mock("./theme", () => ({ useTheme: () => ({ theme: look.theme }) }));

const AT = "2026-10-02T14:00:00Z";
const CREDIT: AttributionLine[] = [{ label: "© Somebody", href: "https://example.org" }];
const table = (over: Partial<TableListing> = {}) => ({
  id: "t1", name: "harbours", file: "tables/a1.parquet", rowCount: 4812, sizeBytes: 223_000, geometryType: "POINT", geometryColumn: "geom",
  createdAt: AT, importedAt: AT, projectIds: [], source: "upload", ...over,
}) as unknown as TableListing;

let host: ReturnType<typeof installDomHost>;
let tabs: ReturnType<typeof otherTabs>;
let container: HostElement;
let root: ReturnType<typeof createRoot>;
/** What the server answers, by address; "making" for every other. */
let answers: Map<string, () => Response>;
let asked: string[];
let revoked: string[];
/** Who watches the root's attributes, and what is on the screen. */
let watching: Set<() => void>;
let seen: boolean;
let observers: Set<{ told: (entries: { isIntersecting: boolean }[]) => void }>;

beforeEach(() => {
  vi.useFakeTimers();
  look.theme = "light";
  host = installDomHost();
  tabs = otherTabs();
  answers = new Map(); asked = []; revoked = []; watching = new Set(); observers = new Set(); seen = true;
  vi.stubGlobal("fetch", vi.fn(async (address: string) => { asked.push(address); return answers.get(address)?.() ?? Response.json({ state: "making" }, { status: 202 }); }));
  vi.stubGlobal("MutationObserver", class {
    constructor(private readonly told: () => void) {}
    observe() { watching.add(this.told); }
    disconnect() { watching.delete(this.told); }
  });
  vi.stubGlobal("IntersectionObserver", class {
    constructor(readonly told: (entries: { isIntersecting: boolean }[]) => void) {}
    observe() { observers.add(this); this.told([{ isIntersecting: seen }]); }
    disconnect() { observers.delete(this); }
  });
  let pictures = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${++pictures}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((src) => { revoked.push(src); });
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  tabs.uninstall();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  host.uninstall();
});

const noop = () => {};
const actions = (of: TableListing) => ({ table: of, onOpen: noop, onQuery: noop, onAddToMap: noop, onFile: noop, onDelete: noop });
const cards = (...tables: TableListing[]) => tables.map((t) => <TableCard key={t.id} table={t} index={0} actions={actions(t)} />);
const draw = (content: ReactNode) => act(async () => root.render(
  <SignedIn account={{ name: "Ada", sqlName: "ada" }}><OtherTabsLook />
    <TablePicturesShown credit={CREDIT}>{content}<TablePicturesCredit /></TablePicturesShown>
  </SignedIn>));
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const withMaps = () => host.document.documentElement.setAttribute("data-look-datacards", "map");
const picture = () => new Response(new Blob(["webp"]), { headers: { "content-type": "image/webp", etag: '"a"' } });
/** The person goes elsewhere for a while and comes back: the tab, or the card on the screen. */
const comeBack = async (how: "to the tab" | "to the card") => {
  const look = async (there: boolean) => act(async () => {
    if (how === "to the card") for (const observer of observers) observer.told([{ isIntersecting: there }]);
    else { (host.document as unknown as { visibilityState: string }).visibilityState = there ? "visible" : "hidden"; host.document.dispatchEvent(new HostEvent("visibilitychange")); }
  });
  await look(false); await pass(FRESH_MS); await look(true); await pass(IN_VIEW_MS);
};
const address = (id: string, theme = "light") => `/api/tables/${id}/picture?theme=${theme}&width=720`;
const strips = () => container.querySelectorAll("[data-table-strip]").map((el) => el.getAttribute("data-table-strip"));
const images = () => container.querySelectorAll("img").map((img) => img.getAttribute("src"));
const credit = () => container.querySelectorAll("[data-picture-credit]").map((el) => el.textContent);
/** The words of the card's link, line by line. */
const lines = () => container.querySelectorAll("[data-table-card]").map((card) => {
  const [strip, body] = card.children[0].children;
  return [strip.textContent, ...body.children.map((line) => line.textContent)];
});

describe("without small maps", () => {
  it("is the card it always was, and asks the server for nothing", async () => {
    await draw(cards(table()));
    await pass(60_000);
    expect(lines()[0].slice(0, 1)).toEqual(["4,812 rows · 218 KB"]);
    expect(container.querySelectorAll("[data-card-count]")).toHaveLength(0);
    const strip = container.querySelector("[data-table-card]")!.children[0].children[0];
    expect([strip.className.includes("mapStrip"), strip.getAttribute("style") ?? strip.style.height]).toEqual([false, "92px"]);
    await comeBack("to the tab");
    expect([asked, observers.size, strips(), credit()]).toEqual([[], 0, [], []]);
  });
});

describe("with small maps", () => {
  beforeEach(withMaps);

  it("puts the picture on top, the name first and the rows in small under it", async () => {
    answers.set(address("t1"), picture);
    await draw(cards(table()));
    expect([strips(), images(), credit()]).toEqual([["drawing"], [], []]);
    await pass(IN_VIEW_MS);
    expect(asked).toEqual([address("t1")]);
    expect([strips(), images()]).toEqual([["map"], ["blob:1"]]);
    const [strip, name, count, chips] = lines()[0];
    expect(strip).toBe("");
    expect(name).toMatch(/^harboursharbours/);
    expect(count).toBe("4,812 rows · 218 KB");
    expect(chips).toContain("Points");
    expect(credit()).toEqual(["Map previews:© Somebody"]);
  });

  it("counts one row as one", async () => {
    await draw(cards(table({ rowCount: 1 })));
    expect(lines()[0][2]).toBe("1 row · 218 KB");
  });

  it.each([
    ["without geometry", { geometryColumn: null, geometryType: null }, null, 0],
    ["without a shape", {}, () => Response.json({ state: "none" }), 1],
    ["somebody else took away", {}, () => Response.json({ error: { code: "not_found" } }, { status: 404 }), 1],
    ["the server could not answer for", {}, () => new Response("", { status: 500 }), 1],
  ] as const)("keeps the drawing for a table %s, in the new layout and without a word", async (_, over, answer, asks) => {
    if (answer) answers.set(address("t1"), answer);
    await draw(cards(table(over)));
    await pass(600_000);
    expect(asked).toHaveLength(asks);
    expect([strips(), images(), credit()]).toEqual([["drawing"], [], []]);
    expect(container.querySelectorAll("svg").length).toBeGreaterThan(0);
    expect(lines()[0][2]).toBe("4,812 rows · 218 KB");
    expect(container.textContent).not.toMatch(/preview|error|could not/i);
  });

  it("asks only for the cards on the screen of a tab that is looked at", async () => {
    seen = false;
    await draw(cards(table(), table({ id: "t2", name: "quays" })));
    await pass(600_000);
    expect(asked).toEqual([]);
    const [, second] = [...observers];
    await act(async () => second.told([{ isIntersecting: true }]));
    await pass(IN_VIEW_MS);
    expect(asked).toEqual([address("t2")]);
    (host.document as unknown as { visibilityState: string }).visibilityState = "hidden";
    await act(async () => { host.document.dispatchEvent(new HostEvent("visibilitychange")); });
    await pass(600_000);
    expect(asked).toHaveLength(1);
  });

  it("brings the picture by itself once it is made", async () => {
    await draw(cards(table()));
    await pass(IN_VIEW_MS);
    expect(strips()).toEqual(["drawing"]);
    answers.set(address("t1"), picture);
    await pass(AGAIN_MS[0]);
    expect([strips(), images()]).toEqual([["map"], ["blob:1"]]);
  });

  it("does not show the old picture after a change of the data or of the theme", async () => {
    answers.set(address("t1"), picture);
    await draw(cards(table()));
    await pass(IN_VIEW_MS);
    expect(images()).toEqual(["blob:1"]);
    answers.delete(address("t1"));
    await draw(cards(table({ file: "tables/b2.parquet" })));
    expect([strips(), images(), revoked, credit()]).toEqual([["drawing"], [], ["blob:1"], []]);
    answers.set(address("t1"), picture);
    await pass(IN_VIEW_MS);
    expect(images()).toEqual(["blob:2"]);
    look.theme = "dark";
    await draw(cards(table({ file: "tables/b2.parquet" })));
    expect([strips(), images()]).toEqual([["drawing"], []]);
    await pass(IN_VIEW_MS);
    expect(asked.at(-1)).toBe(address("t1", "dark"));
  });

  it("keeps the credit while one picture is left, and lets go of a picture with its card", async () => {
    for (const id of ["t1", "t2"]) answers.set(address(id), picture);
    const both = [table(), table({ id: "t2", name: "quays" })];
    await draw(cards(...both));
    await pass(IN_VIEW_MS);
    await draw(cards(both[1]));
    expect([images(), revoked, credit().length]).toEqual([["blob:2"], ["blob:1"], 1]);
    await draw(null);
    expect([revoked, credit(), observers.size]).toEqual([["blob:1", "blob:2"], [], 0]);
  });

  it.each(["to the tab", "to the card"] as const)("lets go of the picture of a table somebody lost, once they come back %s", async (how) => {
    answers.set(address("t1"), picture);
    await draw(cards(table()));
    await pass(IN_VIEW_MS);
    await comeBack(how);
    // Still theirs: the same picture stands, and was not fetched into a new one.
    expect([asked.length, images(), revoked]).toEqual([2, ["blob:1"], []]);
    // The connection is down, or the server is: nothing is known, and it stays.
    for (const answer of [() => { throw new TypeError("Failed to fetch"); }, () => new Response("", { status: 503 })]) {
      answers.set(address("t1"), answer);
      await comeBack(how);
      expect([strips(), images(), credit().length]).toEqual([["map"], ["blob:1"], 1]);
    }
    answers.set(address("t1"), () => Response.json({ error: { code: "not_found" } }, { status: 404 }));
    await comeBack(how);
    expect([asked.length, strips(), images(), revoked, credit()]).toEqual([5, ["drawing"], [], ["blob:1"], []]);
  });

  it("shows the other picture when a table has one", async () => {
    answers.set(address("t1"), picture);
    await draw(cards(table()));
    await pass(IN_VIEW_MS);
    answers.set(address("t1"), () => new Response(new Blob(["other"]), { headers: { "content-type": "image/webp", etag: '"b"' } }));
    await comeBack("to the tab");
    expect([images(), revoked]).toEqual([["blob:2"], ["blob:1"]]);
  });

  it("goes back to the drawing when the picture does not open", async () => {
    answers.set(address("t1"), picture);
    await draw(cards(table()));
    await pass(IN_VIEW_MS);
    await act(async () => { container.querySelector("img")!.dispatchEvent(new HostEvent("error")); });
    expect([strips(), images(), credit()]).toEqual([["drawing"], [], []]);
  });
});

it("follows the switch turned in another tab of the same person", async () => {
  await draw(cards(table()));
  const say = (account: string, dataCards: string) => act(async () => { tabs.say(account, { ...defaultLook(), dataCards }); for (const told of watching) told(); });
  await say("bob", "map");
  expect(strips()).toEqual([]);
  await say("ada", "map");
  expect(strips()).toEqual(["drawing"]);
  await say("ada", "drawing");
  expect([strips(), observers.size]).toEqual([[], 0]);
});
