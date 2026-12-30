import { generateKeyPairSync } from "node:crypto";
import type { Database } from "better-sqlite3";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRIVATE_PAGES } from "../../../scripts/page-addresses.mjs";
import { HOSTILE_ADDRESSES } from "../../../test-support/hostile-addresses";
import { proxy } from "@/proxy";
import { socketRequest } from "@/lib/assistant/testing/socket-request";
import * as metadata from "@/lib/metadata/db";
import { createFirstAccount } from "./accounts";
import { askedPage, signInAddress, WORKSPACE_PAGES } from "./asked-page";
import { gateRequest } from "./gate";
import { SESSION_COOKIE } from "./http";

/**
 * The page a person asked for before signing in travels in the sign-in
 * page's address, which anybody can write a link to. What comes out of it is
 * a page of this app or nothing.
 */
const ORIGIN = "https://dezfil.example";
const carried = (address: string) => askedPage(`?next=${encodeURIComponent(address)}`, ORIGIN);

/** Pages as people open them, with what stands behind the question mark. */
const ASKED = [
  "/data", "/maps/5f0c", "/maps/5f0c?layer=a%20b&layer=c", "/tables/trees?geometry=set", "/settings/tokens", "/settings",
  "/users", "/sql", "/connections/new", "/workflows/w1", "/projects/p1", "/templates/t1", "/developer", "/data?project=a%2Fb&back=https%3A%2F%2Fa.example",
  "/tables/z%C3%A4hlung",
];

describe("the page a sign-in address carries", () => {
  it.each(ASKED)("is %s again, parameters and all", page => {
    expect(carried(page)).toBe(page);
    const address = signInAddress(page, ORIGIN);
    expect(address).toBe(`/sign-in?next=${encodeURIComponent(page)}`);
    expect(askedPage(new URL(address, ORIGIN).search, ORIGIN)).toBe(page);
  });

  it.each(HOSTILE_ADDRESSES)("is nothing for %j", address => {
    expect(carried(address)).toBeNull();
    // The same text as a link would hold it, not encoded, and encoded twice.
    expect(askedPage(`?next=${address.replace(/[&#]/g, encodeURIComponent)}`, ORIGIN)).toBeNull();
    expect(askedPage(`?next=${encodeURIComponent(encodeURIComponent(address))}`, ORIGIN)).toBeNull();
    expect(signInAddress(address, ORIGIN)).toBe("/sign-in");
  });

  it("is nothing when the address names two, whichever comes first", () => {
    for (const other of ["/data", "/maps", "//elsewhere.example", ""]) {
      expect(askedPage(`?next=/data&next=${encodeURIComponent(other)}`, ORIGIN)).toBeNull();
      expect(askedPage(`?next=${encodeURIComponent(other)}&next=/data`, ORIGIN)).toBeNull();
    }
  });

  it("is short enough, encoded, for the room a proxy leaves an answer's headers", () => {
    // A blank is one character to a person, three in an address and five in one that carries it.
    const page = (blanks: number, rest = "") => `/data?q=${"%20".repeat(blanks)}${rest}`, whole = (asked: string) => ORIGIN + signInAddress(asked, ORIGIN);
    let blanks = 1;
    while (signInAddress(page(blanks + 1), ORIGIN) !== "/sign-in") blanks += 1;
    expect(blanks).toBeGreaterThan(300);
    let fill = "";
    while (signInAddress(page(blanks, `${fill}a`), ORIGIN) !== "/sign-in") fill += "a";
    expect(whole(page(blanks, fill))).toHaveLength(1_999);
    expect(carried(page(blanks, fill))).toBe(page(blanks, fill));
    // Read by the same measure as written, so no longer one gets in by hand.
    expect(carried(page(blanks, `${fill}a`))).toBeNull();
  });

  it("is nothing when none was asked for", () => {
    for (const search of ["", "?", "?go=home", "?NEXT=/data"]) expect(askedPage(search, ORIGIN)).toBeNull();
  });

  it("never leads off this origin, read again as the browser reads it", () => {
    let pages = 0;
    for (const address of [...ASKED, ...HOSTILE_ADDRESSES]) for (const text of [address, encodeURIComponent(address), encodeURIComponent(encodeURIComponent(address))]) {
      const page = askedPage(`?next=${text.replace(/[&#]/g, encodeURIComponent)}`, ORIGIN);
      if (page === null) continue;
      pages += 1;
      expect(page).toMatch(/^\/[a-z]/);
      expect(page).not.toContain("\\");
      for (const from of [ORIGIN, `${ORIGIN}/sign-in?next=x`]) {
        const read = new URL(page, from);
        expect(read.origin).toBe(ORIGIN);
        expect(read.pathname + read.search).toBe(page);
      }
    }
    expect(pages).toBeGreaterThanOrEqual(ASKED.length);
  });

  it("knows every page of the workspace, so that a new one is not forgotten", () => {
    // Home is where everybody goes who opens the instance, and asks for nothing.
    const first = new Set(PRIVATE_PAGES.map(page => page.split("/")[1]).filter(name => name !== "" && name !== "render"));
    expect([...WORKSPACE_PAGES].toSorted()).toEqual([...first].toSorted());
  });
});

describe("the front check", () => {
  const origin = "http://instance.test";
  let db: Database, cookie: string;
  beforeEach(async () => {
    db = metadata.open(":memory:"); vi.spyOn(metadata, "metadataDb").mockReturnValue(db);
    cookie = `${SESSION_COOKIE}=${(await createFirstAccount({ name: "Ada", email: "ada@example.test", password: "field notebooks at dawn" }, db)).secret}`;
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); db.close(); });
  const goes = (address: string, headers: Record<string, string> = {}, method = "GET") => {
    const response = gateRequest(new NextRequest(socketRequest(new Request(origin + address, { method, headers: { origin, ...headers } }))));
    expect(response.status, address).toBe(307);
    expect(response.headers.get("cache-control"), address).toBe("private, no-store");
    return response.headers.get("location")!.replace(origin, "");
  };

  it.each(ASKED)("takes %s along to the sign-in page", page => {
    expect(goes(page)).toBe(`/sign-in?next=${encodeURIComponent(page)}`);
    expect(goes(page, { cookie: `${SESSION_COOKIE}=ended` })).toBe(`/sign-in?next=${encodeURIComponent(page)}`);
    expect(goes(page, {}, "HEAD")).toBe(`/sign-in?next=${encodeURIComponent(page)}`);
  });

  it("takes nothing along from Home, from what is no page of the workspace, and from what is no visit", () => {
    for (const address of ["/", "/?from=elsewhere", "/future-page", "/render/m1", "/_next/data/build/maps.json", "/private.svg", "//elsewhere.example/maps"]) expect(goes(address), address).toBe("/sign-in");
    expect(goes("/maps", {}, "POST")).toBe("/sign-in");
  });

  it("says the same of a private map that is there and of one that is not", async () => {
    const owner = db.prepare("SELECT id FROM accounts").get() as { id: string }, at = "2026-01-01T00:00:00.000Z";
    db.prepare("INSERT INTO maps (id, name, created_at, updated_at, owner_id) VALUES ('there', 'Private plans', ?, ?, ?)").run(at, at, owner.id);
    // The whole front of the app, which tells the two apart for the map's owner.
    const front = (id: string, headers: Record<string, string> = {}) => proxy(new NextRequest(socketRequest(new Request(`${origin}/maps/${id}?layer=a`, { headers }))));
    const whole = async (id: string, headers?: Record<string, string>) => {
      const answer = await front(id, headers);
      return JSON.stringify({ status: answer.status, headers: [...answer.headers].filter(([name]) => name !== "set-cookie"), body: await answer.text() }).replaceAll(id, "this-one");
    };
    expect(await whole("there", { cookie })).not.toBe(await whole("nowhere", { cookie }));
    expect(await whole("there")).toBe(await whole("nowhere"));
    expect(await whole("there")).toContain("/sign-in?next=%2Fmaps%2Fthis-one%3Flayer%3Da");
    expect(await whole("there", { cookie: `${SESSION_COOKIE}=ended` })).toBe(await whole("nowhere", { cookie: `${SESSION_COOKIE}=ended` }));
  });

  it("leads somebody who is signed in by now to the page, and Home without one", () => {
    expect(goes(`/sign-in?next=${encodeURIComponent("/maps/5f0c?layer=a")}`, { cookie })).toBe("/maps/5f0c?layer=a");
    expect(goes("/sign-in", { cookie })).toBe("/");
    for (const address of HOSTILE_ADDRESSES) expect(goes(`/sign-in?next=${encodeURIComponent(address)}`, { cookie }), address).toBe("/");
  });

  it("carries no page on an instance whose people sign in through a service of their own", () => {
    const forget = () => Reflect.deleteProperty(process, Symbol.for("dezfil.external-sign-in"));
    vi.stubEnv("DEZFIL_EXTERNAL_SIGN_IN_KEYS", generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }).x!);
    vi.stubEnv("DEZFIL_EXTERNAL_SIGN_IN_AUDIENCE", "instance"); vi.stubEnv("DEZFIL_EXTERNAL_SIGN_IN_URL", "https://door.example/sign-in"); forget();
    try {
      expect(goes("/data")).toBe("/sign-in");
      expect(goes(`/sign-in?next=${encodeURIComponent("/data")}`, { cookie })).toBe("/");
    } finally { forget(); }
  });
});
