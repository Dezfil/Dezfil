import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DocumentSequence } from "./document-sequence";
import { readStored, saveUntilAnswered } from "./save-again";
import { wire, type Wire } from "./workflow-canvas/fetch-wire";

/** One document that holds a name, saved over a wire the test answers and a
 * clock the test turns. */
let w: Wire, sequence: DocumentSequence;
beforeEach(() => {
  vi.useFakeTimers({ now: 1_000 });
  vi.spyOn(Math, "random").mockReturnValue(0);
  w = wire(); vi.stubGlobal("fetch", w.fetch);
  sequence = new DocumentSequence("d");
  sequence.accept({ editRevision: "seen" });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

type Doc = { name: string };
const save = (made = Date.now()) => saveUntilAnswered<Doc>({
  sequence, made, path: "/d",
  init: { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "new" }) },
  find: async () => {
    const held = await readStored<Doc>("/d");
    return held?.name === "new" ? held : null;
  },
});
const turn = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const patch = () => w.pending("PATCH", "/d");
const read = () => w.pending("GET", "/d");
const later = (status: number, after?: string) => new Response("Come back later.", { status, headers: after ? { "retry-after": after } : {} });
/** Answers a request with a response of the test's own. */
function answers(...responses: (Response | "cut")[]) {
  const fetch = vi.fn(async (path: RequestInfo | URL, init?: RequestInit) => {
    void path; void init;
    const next = responses.shift();
    if (!next) throw new Error("One request too many.");
    if (next === "cut") throw new TypeError("Failed to fetch");
    return next;
  });
  vi.stubGlobal("fetch", fetch);
  return () => fetch.mock.calls.map(([, init]) => init?.method ?? "GET");
}

it("stores an edit at the first try and says nothing of it", async () => {
  const states: unknown[] = [];
  sequence.saves.subscribe(() => states.push(sequence.saves.snapshot()));
  const saved = save();
  expect(patch()[0].headers.get("X-Edit-Revision")).toBe("seen");
  patch()[0].ok({ name: "new" });
  expect(await saved).toEqual({ kind: "stored", body: { name: "new" } });
  expect(states).toEqual([{ out: true, since: null, late: false }, { out: false, since: null, late: false }]);
});

it.each([429, 502, 503, 504])("tries again after %i, later each time, reading first whether the edit arrived", async (status) => {
  const old = () => Response.json({ name: "old" });
  const sent = answers(later(status), old(), later(status), old(), later(status), old(), Response.json({ name: "new" }));
  const saved = save();
  await turn();
  for (const [wait, before] of [[1_000, 1], [2_000, 3], [4_000, 5]]) {
    await turn(wait - 1);
    expect(sent()).toHaveLength(before);
    expect(sequence.saves.snapshot()).toEqual({ out: true, since: 1_000, late: false });
    await turn(1);
    expect(sent()).toHaveLength(before + 2);
  }
  expect(await saved).toEqual({ kind: "stored", body: { name: "new" } });
  expect(sent()).toEqual(["PATCH", "GET", "PATCH", "GET", "PATCH", "GET", "PATCH"]);
  expect(sequence.saves.snapshot()).toEqual({ out: false, since: null, late: true });
  sequence.saves.said();
  expect(sequence.saves.snapshot().late).toBe(false);
});

it("never comes back sooner than Retry-After says, the read's own too", async () => {
  const sent = answers(later(503, "30"), later(429, "40"), Response.json({ name: "old" }), Response.json({ name: "new" }));
  const saved = save();
  await turn(29_999);
  expect(sent()).toHaveLength(1);
  await turn(1);
  expect(sent()).toHaveLength(2);
  await turn(39_999);
  expect(sent()).toHaveLength(2);
  await turn(1);
  expect((await saved).kind).toBe("stored");
});

it("asks at once after a first dropped connection, and waits after the next", async () => {
  const sent = answers("cut", Response.json({ name: "old" }), "cut", Response.json({ name: "old" }), Response.json({ name: "new" }));
  const saved = save();
  await turn();
  expect(sent()).toEqual(["PATCH", "GET", "PATCH"]);
  expect(sequence.saves.snapshot().since).toBe(1_000);
  await turn(1_000);
  expect((await saved).kind).toBe("stored");
});

it.each(["cut", "truncated", "bodyFailure"] as const)("does not write twice when the answer of a stored edit is lost: %s", async (lost) => {
  const saved = save();
  patch()[0][lost]();
  await turn();
  read()[0].ok({ name: "new" });
  expect(await saved).toEqual({ kind: "found", body: { name: "new" } });
  expect(w.calls.map((call) => call.method)).toEqual(["PATCH", "GET"]);
  expect(sequence.stale).toBe(false);
});

it("takes its own earlier try for stored when that one arrives after the read", async () => {
  const saved = save();
  patch()[0].cut(); await turn();
  read()[0].ok({ name: "old" }); await turn();
  patch()[0].refuse(409, "stale_revision", "This item has changed."); await turn();
  read()[0].ok({ name: "new" });
  expect((await saved).kind).toBe("found");
  expect(sequence.stale).toBe(false);
});

it("takes a first stale refusal for its own work when the browser repeated the save itself", async () => {
  const saved = save();
  patch()[0].refuse(409, "stale_revision", "This item has changed."); await turn();
  read()[0].ok({ name: "new" });
  expect((await saved).kind).toBe("found");
  expect(sequence.stale).toBe(false);
});

it("is refused over somebody else's change, and the document halts", async () => {
  const saved = save();
  patch()[0].refuse(503, "later", "Come back later."); await turn(1_000);
  read()[0].ok({ name: "theirs" }); await turn();
  expect(patch()[0].headers.get("X-Edit-Revision")).toBe("seen");
  patch()[0].refuse(409, "stale_revision", "This item has changed."); await turn();
  read()[0].ok({ name: "theirs" });
  expect((await saved).kind).toBe("refused");
  expect(sequence.stale).toBe(true);
  expect(sequence.saves.snapshot()).toEqual({ out: false, since: null, late: false });
});

it("keeps the revision its turn began with, whatever the page has read since", async () => {
  const saved = save();
  patch()[0].refuse(503, "later", "Come back later."); await turn(500);
  sequence.accept({ editRevision: "theirs" });
  await turn(500);
  read()[0].ok({ name: "old" }); await turn();
  expect(patch()[0].headers.get("X-Edit-Revision")).toBe("seen");
  patch()[0].ok({ name: "new" });
  expect((await saved).kind).toBe("stored");
});

it("says of each save what became of it, whatever else is on its way", async () => {
  const drawn = sequence.saves.begin();
  const saved = save();
  patch()[0].refuse(503, "later", "Come back later."); await turn(1_000);
  expect(sequence.saves.snapshot()).toEqual({ out: true, since: 1_000, late: false });
  read()[0].ok({ name: "new" });
  expect((await saved).kind).toBe("found");
  expect(sequence.saves.snapshot()).toEqual({ out: true, since: null, late: true });
  drawn.end(false);
  expect(sequence.saves.snapshot()).toEqual({ out: false, since: null, late: true });
});

it("says since when the oldest of the edits waits that is not stored", async () => {
  const [first, second] = [sequence.saves.begin(), sequence.saves.begin()];
  second.waits(3_000); first.waits(2_000);
  expect(sequence.saves.snapshot().since).toBe(2_000);
  first.end(true);
  expect(sequence.saves.snapshot()).toEqual({ out: true, since: 3_000, late: false });
  second.end(false);
  expect(sequence.saves.snapshot()).toEqual({ out: false, since: null, late: false });
});

it.each([400, 403, 404, 409])("hands on a refusal with %i after one try", async (status) => {
  const saved = save();
  patch()[0].refuse(status, "no", "No.");
  const answer = await saved;
  expect(answer.kind === "refused" && answer.response.status).toBe(status);
  expect(w.calls).toHaveLength(1);
});

it("asks a server that broke over a save whether it stored it, and hands on the refusal where it did not", async () => {
  const saved = save();
  patch()[0].refuse(500, "internal", "No."); await turn();
  read()[0].ok({ name: "old" });
  const answer = await saved;
  expect(answer.kind === "refused" && answer.response.status).toBe(500);
  expect(patch()).toHaveLength(0);
});

it("takes a save for stored that broke only after it was", async () => {
  const saved = save();
  patch()[0].refuse(500, "internal", "No."); await turn();
  read()[0].ok({ name: "new" });
  expect((await saved).kind).toBe("found");
});

it.each(["cut", "busy"] as const)("knows nothing of a save that broke until a read is answered: %s", async (lost) => {
  const outcome = vi.fn(), saved = save().then((answer) => { outcome(answer.kind); return answer; });
  patch()[0].refuse(500, "internal", "No."); await turn();
  if (lost === "cut") read()[0].cut(); else read()[0].refuse(503, "later", "Come back later.");
  await turn(1_000);
  expect(outcome).not.toHaveBeenCalled();
  read()[0].ok({ name: "new" });
  expect((await saved).kind).toBe("found");
  expect(w.calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
});

it("sends again when the read is refused, so that the save hears the refusal itself", async () => {
  const saved = save();
  patch()[0].cut(); await turn();
  read()[0].refuse(404, "not_found", "This map does not exist."); await turn();
  patch()[0].refuse(404, "not_found", "This map does not exist.");
  expect((await saved).kind).toBe("refused");
  expect(sequence.halted?.kind).toBe("missing");
});

it("ends with the editor, in the middle of a wait", async () => {
  const saved = save();
  patch()[0].refuse(503, "later", "Come back later."); await turn(500);
  sequence.dispose();
  expect(await saved).toEqual({ kind: "over" });
  await turn(120_000);
  expect(w.calls).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
});

it("ends with the session, which stops its requests itself", async () => {
  vi.stubGlobal("fetch", async () => { throw new DOMException("The session ended.", "AbortError"); });
  expect(await save()).toEqual({ kind: "over" });
});

it("says since when the edit that waits was made, not when its turn came", async () => {
  const made = Date.now();
  await turn(5_000);
  void save(made);
  patch()[0].refuse(503, "later", "Come back later."); await turn();
  expect(sequence.saves.snapshot().since).toBe(made);
  sequence.dispose();
});
