import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectPersonWire } from "./people";
import { carryOut, noteOf, type Outcome, type ShareAct } from "./share-acts";

/**
 * What a change to a project's people comes to, against a server that keeps
 * them: one that answers, one that refuses, one that stores and then breaks,
 * one that breaks before it stores, and one that is gone.
 */

const person = (sqlName: string, name: string, role: ProjectPersonWire["role"]): ProjectPersonWire => ({ sqlName, name, role, deactivated: false });
const lena = person("lena", "Lena Vogel", "owner");
const jonas = person("jonas", "Jonas Weber", "viewer");
const ilse = { name: "Ilse Brandt", sqlName: "ilse" };
const mara = { name: "Mara Klein", sqlName: "mara" };

type Break = "internal" | "proxy" | "cut" | "lost" | "full";
let people: ProjectPersonWire[];
/** What the write does: answers, or breaks before or after it stored. */
let write: { stores: boolean; then: "answers" | Break | { status: number; code: string; words: string } };
/** What the read of the people does. */
let read: "answers" | "lost" | "internal" | "gone";
let asked: string[];

const refusal = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status });
function broken(how: Break): Response {
  if (how === "lost") throw new TypeError("Failed to fetch");
  if (how === "proxy") return new Response("<h1>Bad gateway</h1>", { status: 502 });
  if (how === "cut") return new Response('{"people":[', { status: 200 });
  if (how === "full") return refusal(507, "storage_exhausted", "The disk is full.");
  return refusal(500, "internal", "An unexpected server error occurred.");
}
beforeEach(() => {
  people = [lena, jonas];
  write = { stores: true, then: "answers" };
  read = "answers";
  asked = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    asked.push(`${method} ${url}`);
    if (method === "GET") {
      if (read === "gone") return refusal(404, "not_found", "The requested resource was not found.");
      return read === "answers" ? Response.json({ people }) : broken(read);
    }
    const body = init?.body ? (JSON.parse(String(init.body)) as { role?: "viewer" | "editor"; to?: string }) : {};
    const sqlName = url.split("/").at(-1)!;
    if (write.stores) {
      if (url.endsWith("/transfer")) {
        // Its former owner is told of the new one and themselves alone.
        people = [{ ...jonas, role: "owner" }, { ...lena, role: "editor" }];
      } else if (method === "DELETE") people = people.filter((p) => p.sqlName !== sqlName);
      else people = [...people.filter((p) => p.sqlName !== sqlName), person(sqlName, "", body.role!)];
    }
    if (write.then === "answers") return Response.json(url.endsWith("/transfer") ? { id: "p" } : { people });
    return typeof write.then === "string" ? broken(write.then) : refusal(write.then.status, write.then.code, write.then.words);
  }));
});
afterEach(() => vi.unstubAllGlobals());

const ACTS: [string, ShareAct, string, string][] = [
  ["adding", { kind: "add", person: ilse, role: "viewer" }, "Ilse Brandt wasn’t added.", "Ilse Brandt was added"],
  ["a role", { kind: "role", person: jonas, role: "editor" }, "Jonas Weber’s role wasn’t changed.", "Jonas Weber’s role was changed"],
  ["removing", { kind: "remove", person: jonas }, "Jonas Weber wasn’t removed.", "Jonas Weber was removed"],
  ["putting back", { kind: "restore", person: mara, role: "editor" }, "Mara Klein wasn’t put back.", "Mara Klein was put back"],
  ["handing over", { kind: "transfer", person: jonas }, "The project wasn’t handed over.", "the project was handed over"],
];
const carry = (act: ShareAct) => carryOut("p", act, "lena");
const said = (act: ShareAct, outcome: Outcome) => {
  if (outcome.is === "done") return "done";
  const { text, reload } = noteOf(act, outcome);
  return reload ? `${text} [Reload]` : text;
};

describe.each(ACTS)("%s", (_what, act, first, confirm) => {
  it("is done when the server says so, and nothing more is asked", async () => {
    expect((await carry(act)).is).toBe("done");
    expect(asked).toHaveLength(1);
  });

  it.each(["internal", "proxy", "cut", "lost"] as const)("is done when it was stored though the answer broke (%s)", async (then) => {
    write = { stores: true, then };
    const outcome = await carry(act);
    expect(outcome.is).toBe("done");
    // A former owner's reading is not everybody.
    expect(outcome.is === "done" && outcome.people).toEqual(act.kind === "transfer" ? null : people);
    expect(asked).toHaveLength(2);
  });

  it.each(["internal", "proxy", "cut", "lost"] as const)("did not happen when nothing was stored (%s)", async (then) => {
    write = { stores: false, then };
    const outcome = await carry(act);
    expect(said(act, outcome)).toBe(`${first} The server had a problem. Try again.`);
    expect(outcome.is === "refused" && outcome.people).toEqual([lena, jonas]);
  });

  it("gives the server's own reason where it had one, whatever the status", async () => {
    write = { stores: false, then: "full" };
    expect(said(act, await carry(act))).toBe(`${first} The disk is full.`);
    write = { stores: false, then: { status: 400, code: "invalid_request", words: "No active person has that SQL name." } };
    asked = [];
    expect(said(act, await carry(act))).toBe(`${first} No active person has that SQL name.`);
    expect(asked).toHaveLength(1);
  });

  it.each(["lost", "internal"] as const)("cannot be told when the people cannot be read either (%s)", async (how) => {
    write = { stores: true, then: "lost" };
    read = how;
    expect(said(act, await carry(act))).toBe(`Couldn’t confirm that ${confirm}. Check your connection, then try again.`);
  });

  it("offers a reload where the reader no longer owns the project, or is no longer in it", async () => {
    write = { stores: false, then: { status: 403, code: "forbidden", words: "Only Jonas can change who this project is shared with." } };
    expect(said(act, await carry(act))).toBe(`${first} Only Jonas can change who this project is shared with. [Reload]`);
    write = { stores: false, then: { status: 404, code: "not_found", words: "The requested resource was not found." } };
    expect(said(act, await carry(act))).toBe(`${first} The requested resource was not found. [Reload]`);
  });

  it("claims nothing from a list that is not everybody: the ownership changed in another window", async () => {
    write = { stores: false, then: "lost" };
    // Mara owns it now: the reader is told of her and themselves alone.
    people = [{ ...mara, role: "owner", deactivated: false }, { ...lena, role: "editor" }];
    expect(said(act, await carry(act))).toBe(`Couldn’t confirm that ${confirm}. You are no longer the owner of this project. [Reload]`);
    read = "gone";
    expect(said(act, await carry(act))).toBe(`Couldn’t confirm that ${confirm}. You are no longer the owner of this project. [Reload]`);
  });
});

describe("several people", () => {
  const act = ACTS[0][1];
  const eli = { name: "Eli Brandt", sqlName: "eli" }, kai = { name: "Kai Ito", sqlName: "kai" };
  it("names the refused one and those not tried yet", () => {
    const refused = { is: "refused", why: "Try later.", ended: false } as const;
    expect(noteOf(act, refused, [mara]).text).toBe("Ilse Brandt and Mara Klein weren’t added. Try later.");
    expect(noteOf(act, refused, [mara, eli, kai]).text).toBe("Ilse Brandt, Mara Klein and 2 more people weren’t added. Try later.");
  });
  it("keeps apart who may have been added from who was not", () => {
    expect(noteOf(act, { is: "unknown", ended: false }, [mara]).text)
      .toBe("Couldn’t confirm that Ilse Brandt was added. Mara Klein wasn’t added. Check your connection, then try again.");
  });
});
