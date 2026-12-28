import { afterEach, describe, expect, it, vi } from "vitest";
import { readOperations, readRecipes, readTables } from "./api";
import { fetchConnectionLedger, fetchConnections, fetchSnapshots } from "./connections/connection-view";
import { asRequest, failureFacts, failureKind, ReadFailure, readJson } from "./read-failure";
import { loadProjectsWorld } from "./projects/read";
import { readProjectsDirectory } from "./scope/use-scope-world";
import { accountRequest, failureMessage } from "./settings/api";

/**
 * A failed read keeps its sentence, the one its note has always shown, and
 * beside it what happened: the status, the server's own code and words. The
 * sentences below are written out, never taken from the code.
 */

afterEach(() => vi.unstubAllGlobals());
const answers = (answer: () => Response | Promise<Response>) => vi.stubGlobal("fetch", vi.fn(async () => answer()));
const caught = async (read: () => Promise<unknown>): Promise<Error> => {
  try { await read(); } catch (cause) { return cause as Error; }
  throw new Error("the read came");
};
const words = (status: number, code: string, message: string) => () => Response.json({ error: { code, message } }, { status });
const READERS: [string, () => Promise<unknown>, string][] = [
  ["the datasets", readTables, "Couldn't read your tables. Is the server reachable?"],
  ["the workflows", () => readRecipes("workflow"), "Couldn't load the workflows. Is the server reachable?"],
  ["the operations", readOperations, "Couldn't read the operations. Is the server reachable?"],
  ["the projects' names", readProjectsDirectory, "Couldn't load the projects. Is the server reachable?"],
  ["the connections", fetchConnections, "Couldn't load the connections. Is the server reachable?"],
  ["a connection's snapshots", () => fetchSnapshots("c"), "Couldn't load the connection's snapshots. Is the server reachable?"],
  ["an account's read", () => accountRequest("/api/users"), "Couldn't complete this request. Is the server reachable?"],
];

describe.each(READERS)("%s, not read", (_what, read, silent) => {
  it("without any answer", async () => {
    answers(() => { throw new TypeError("Failed to fetch"); });
    const failure = await caught(read);
    expect(failure.message).toBe(silent);
    expect(failureFacts(failure)).toMatchObject({ status: null, code: null, words: null });
  });

  it("in the server's own words", async () => {
    answers(words(500, "internal", "The store is closed."));
    const failure = await caught(read);
    expect(failure.message).toBe("The store is closed.");
    expect(failureFacts(failure)).toMatchObject({ status: 500, code: "internal", words: "The store is closed." });
  });

  it("without a word: the status is kept", async () => {
    answers(() => new Response(null, { status: 503 }));
    const failure = await caught(read);
    expect(failure.message).toBe("The server is busy. Try again in a moment.");
    expect(failureFacts(failure)).toMatchObject({ status: 503, code: null, words: null });
  });
});

describe("what a failure is told by", () => {
  it("is what happened, not its sentence: the same words come from a server that answered", async () => {
    answers(words(500, "internal", "Couldn't read your tables. Is the server reachable?"));
    const failure = await caught(readTables);
    expect(failure.message).toBe("Couldn't read your tables. Is the server reachable?");
    expect(failureKind(failureFacts(failure))).toBe("other");
  });

  it.each([
    [429, null, "busy"], [503, null, "busy"], [503, "ingress_unavailable", "busy"],
    [504, null, "slow"], [408, null, "slow"], [422, "query_timeout", "slow"], [503, "data_processing_timeout", "slow"],
    [500, "internal", "other"], [502, null, "other"], [404, "not_found", "other"], [403, "forbidden", "other"],
    [null, null, "silent"],
  ] as const)("status %s with code %s is %s", (status, code, kind) => {
    expect(failureKind({ status, code, words: null })).toBe(kind);
  });

  it("is unknown for what was no read", () => {
    expect(failureFacts(new Error("Oh."))).toBeUndefined();
    expect(failureKind(undefined)).toBe("other");
    expect(failureMessage(new ReadFailure("Oh.", { status: 500, code: null, words: null }))).toBe("Oh.");
  });
});

describe("an answer that cannot be read", () => {
  it("came whole and is no JSON: the status is known", async () => {
    answers(() => new Response("<h1>Welcome to the hotel</h1>", { status: 200 }));
    expect(failureFacts(await caught(() => readJson("load the maps", "/api/maps")))).toEqual({ status: 200, code: null, words: null });
  });

  it("broke off on the way: no answer", async () => {
    answers(() => new Response(new ReadableStream({ start: (c) => c.error(new TypeError("network error")) }), { status: 200 }));
    const failure = await caught(() => readJson("load the maps", "/api/maps"));
    expect(failure.message).toBe("network error");
    expect(failureKind(failureFacts(failure))).toBe("silent");
  });

  it("refused with an odd body: the sentence of its status, never none", async () => {
    answers(() => Response.json({ error: { code: 7 } }, { status: 500 }));
    const failure = await caught(() => readJson("load the maps", "/api/maps"));
    expect(failure.message).toBe("Request failed (500)");
    expect(failureFacts(failure)).toEqual({ status: 500, code: null, words: null });
  });
});

describe("one read of several", () => {
  it("is named, and keeps everything else", async () => {
    answers(words(404, "not_found", "No project with id p."));
    const failure = await caught(() => asRequest("picked", readJson("load the maps", "/api/maps?project=p")));
    expect(failure.message).toBe("No project with id p.");
    expect(failureFacts(failure)).toEqual({ status: 404, code: "not_found", words: "No project with id p.", request: "picked" });
  });

  it.each([
    ["projects", "/api/projects"], ["maps", "/api/maps"], ["workflows", "/api/recipes?origin=workflow"], ["tables", "/api/tables"],
  ])("is named among the Projects page's four: %s", async (request, failing) => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url === failing ? new Response(null, { status: 503 }) : Response.json(url.startsWith("/api/recipes") ? { recipes: [] } : [])));
    expect(failureFacts(await caught(loadProjectsWorld))).toMatchObject({ status: 503, request });
  });

  it.each([["connections", "/api/connections/postgis"], ["snapshots", "/api/connections/postgis/c/snapshots"]])("is named among the Connections page's two: %s", async (request, failing) => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url === failing ? new Response(null, { status: 503 }) : Response.json([{ id: "c" }])));
    expect(failureFacts(await caught(fetchConnectionLedger))).toMatchObject({ status: 503, request });
  });

  it("fails the Projects page's list with its own sentence", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url === "/api/tables" ? new Response(null, { status: 504 }) : Response.json(url.startsWith("/api/recipes") ? { recipes: [] } : [])));
    const failure = await caught(loadProjectsWorld);
    expect(failure.message).toBe("The server did not answer.");
    expect(failureKind(failureFacts(failure))).toBe("slow");
  });
});
