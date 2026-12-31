import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountForm } from "@/components/testing/field-host";
import { DocumentEditorContext } from "../../document-editor-context";
import { DocumentSequence } from "../../document-sequence";
import { QueryLimitProvider } from "../QueryLimitProvider";
import { answerLimitMs } from "./answer-limit";
import { runEndWords } from "./run-end";
import { useAuthorStep, type AuthorOutcome, type AuthorStepPort } from "./use-author-step";

/** Run, with a server that answers as each case says and a line that can be
 * cut for a while or for good. */

const PATHS = {
  recipe: "POST /api/recipes",
  step: "POST /api/recipes/r/steps",
  start: "POST /api/recipes/r/steps/s/run",
  runs: "GET /api/recipes/r/runs",
  run: "GET /api/operations/runs/job",
  table: "GET /api/tables/out",
  layer: "POST /api/maps/map/layers",
} as const;
type Part = keyof typeof PATHS;

const refusal = (code: string, message: string, status = 409) => () => Response.json({ error: { code, message } }, { status });
const broke = refusal("internal", "An unexpected server error occurred.", 500);
const proxy = (status: number) => () => new Response("<html>", { status });
/** The line hangs: nothing comes, and nothing breaks. */
const hang = () => new Promise<Response>(() => {});
const QUERY_LIMIT = 10_000;
/** The server's longest answer, in seconds. */
const LONGEST = answerLimitMs(QUERY_LIMIT) / 1000;
const cut = () => { throw new TypeError("Failed to fetch"); };

let form: ReturnType<typeof mountForm>;
let port: AuthorStepPort;
let sequence: DocumentSequence;
let calls: string[];
let settledCalls: number;
let began: number;
/** What each part answers instead of its good answer, and between which seconds. */
let answers: Partial<Record<Part, () => Response | Promise<Response>>>;
let line: { from: number; to: number };
/** When the run ends, in seconds. */
let endsAt: number;

const good: Record<Part, () => Response> = {
  recipe: () => Response.json({ recipe: { id: "r", editRevision: "1" } }),
  step: () => Response.json({ step: { id: "s" }, editRevision: "2" }),
  start: () => Response.json({ run: { id: "run", members: [{ jobId: "job" }] } }, { status: 202 }),
  runs: () => listed({ state: "running", jobId: "job" }),
  run: () => Response.json({ run: { id: "job", ...(second() >= endsAt ? { state: "succeeded", output: { id: "t", name: "out" } } : { state: "running" }) } }),
  table: () => Response.json({ geometryColumn: "geom", geometryType: "POLYGON", rowCount: 3 }),
  layer: () => Response.json({ id: "layer" }, { status: 201 }),
};
/** The recipe's runs, with the step's own as it stands, or none. */
const listed = (member: object | null) => Response.json({ runs: member ? [{ members: [{ stepId: "s", state: "pending", jobId: null, stoppedBy: null, stoppedReason: null, ...member }] }] : [] });
const second = () => (Date.now() - began) / 1000;

function Probe({ openIn, hand }: { openIn: number | null; hand: (now: AuthorStepPort) => void }) {
  const now = useAuthorStep({ mapId: "map", openIn, onSettled });
  useEffect(() => hand(now));
  return null;
}
const onSettled = () => { settledCalls += 1; };
/** The drawer, open in a session or closed. */
const drawer = (openIn: number | null) => (
  <QueryLimitProvider ms={QUERY_LIMIT}>
    <DocumentEditorContext.Provider value={{ sequence, request: (input, init) => sequence.enqueue(() => sequence.writeFetch(input, init)), turn: (work) => work() }}>
      <Probe openIn={openIn} hand={(now) => { port = now; }} />
    </DocumentEditorContext.Provider>
  </QueryLimitProvider>
);

beforeEach(async () => {
  form = mountForm();
  calls = []; settledCalls = 0; answers = {}; line = { from: Infinity, to: Infinity }; endsAt = 0;
  const fetcher = async (path: RequestInfo | URL, init?: RequestInit) => {
    // The browser sends nothing for a question that was given up before.
    if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const call = `${init?.method ?? "GET"} ${String(path)}`;
    calls.push(call);
    const part = (Object.keys(PATHS) as Part[]).find((key) => PATHS[key] === call);
    if (!part) throw new Error(`Unexpected call: ${call}`);
    if (second() >= line.from && second() < line.to) return cut();
    const given = (answers[part] ?? good[part])();
    // As the browser does it, a question that was given up ends there.
    return Promise.race([given, new Promise<never>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))))]);
  };
  vi.stubGlobal("fetch", vi.fn(fetcher));
  sequence = new DocumentSequence("map");
  await form.render(drawer(1));
  vi.useFakeTimers();
  began = Date.now();
});
afterEach(() => { vi.useRealTimers(); form.unmount(); vi.unstubAllGlobals(); });

const FORM = Symbol("form");
async function run(seconds = 200): Promise<{ outcome: AuthorOutcome | null; said: string | null; detail: string | null }> {
  let outcome: AuthorOutcome | null = null;
  await act(async () => {
    void port.author({
      recipeId: null, recipeName: "Work", tool: "Buffer", onRecipe() {},
      step: { operation: "buffer", parameters: { name: "out" }, displayName: "Out (Buffer)", form: FORM, warnings: ["Positions may be off."] },
    }).then((value) => { outcome = value; });
    await vi.advanceTimersByTimeAsync(seconds * 1000);
  });
  const end = (outcome as AuthorOutcome | null)?.end ?? port.failure?.end ?? null;
  if (!end) return { outcome, said: null, detail: null };
  const { text, table, after, detail } = runEndWords(end, "Buffer", port.failure?.form === FORM);
  return { outcome, said: `${text}${table ?? ""}${after}`, detail };
}
const count = (part: Part) => calls.filter((call) => call === PATHS[part]).length;

const KEPT = "Buffer didn’t finish. Your settings are kept, so you can run it again.";
const OPEN = "Buffer may still finish. Look in Data before you run it again.";
const LOST = "The connection was lost. Buffer may still finish. Look in Data before you run it again.";
const NOT_ADDED = "Buffer made the dataset out, but it could not be added to this map. You find it in Data.";
const UNKNOWN = "Buffer made the dataset out. It is not known whether it is on this map. Reload the page to see.";

describe("a run that ends well", () => {
  it("is a layer over the dataset, names its tool meanwhile, and settles once", async () => {
    endsAt = 5;
    await run(2);
    expect(port.running).toBe("Buffer");
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(port.running).toBeNull();
    expect(port.failure).toBeNull();
    expect(count("layer")).toBe(1);
    expect(settledCalls).toBe(1);
  });
});

describe("a run that does not", () => {
  it.each<[string, Partial<Record<Part, () => Response>>, string, string | null]>([
    ["the server refuses the step with a reason", { step: refusal("name_taken", "A table named “out” already exists.", 400) }, "A table named “out” already exists.", null],
    ["the queue is full", { start: refusal("operation_queue_full", "20 operations are already waiting to run.", 503) }, "20 operations are already waiting to run.", null],
    ["the server breaks before it runs", { recipe: broke }, KEPT, "An unexpected server error occurred."],
    ["nothing answers before it runs", { step: cut }, KEPT, "The server did not answer."],
    ["a proxy answers for the start, and no run is to be seen", { start: proxy(503), runs: () => listed(null) }, OPEN, "The server is busy. Try again in a moment."],
    ["the run fails with its own reason", { run: () => Response.json({ run: { state: "failed", error: { code: "sql_error", message: "Buffer could not run on this data. Check its settings. Out of Range Error: no" } } }) }, "Buffer could not run on this data. Check its settings.", "Out of Range Error: no"],
    ["the run breaks", { run: () => Response.json({ run: { state: "failed", error: { code: "internal", message: "An unexpected server error occurred." } } }) }, KEPT, "An unexpected server error occurred."],
    ["the run is cancelled elsewhere", { run: () => Response.json({ run: { state: "cancelled" } }) }, "The run was cancelled.", null],
    ["the layer is refused", { layer: refusal("invalid_request", "This layer cannot be drawn.", 400) }, NOT_ADDED, "This layer cannot be drawn."],
    ["the answer about the layer is a proxy's", { layer: proxy(502) }, UNKNOWN, null],
    ["a proxy is busy with the layer", { layer: proxy(503) }, UNKNOWN, null],
    ["the answer about the dataset never comes", { table: proxy(504) }, UNKNOWN, null],
  ])("%s", async (_name, over, sentence, detail) => {
    answers = over;
    const { said, detail: behind } = await run();
    expect({ said, detail: behind }).toEqual({ said: sentence, detail });
    expect(port.running).toBeNull();
    expect(settledCalls).toBe(1);
  });
});

describe("the connection is cut", () => {
  it("for ten seconds while it runs: the run is followed to its layer", async () => {
    line = { from: 1, to: 11 }; endsAt = 6;
    const { outcome, said } = await run();
    expect(said).toBeNull();
    expect(outcome?.layerId).toBe("layer");
  });

  it("for good while it runs: it asks for a minute, then sends the person to Data", async () => {
    line = { from: 1, to: Infinity }; endsAt = 6;
    expect((await run(55)).said).toBeNull();
    expect(port.running).toBe("Buffer");
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(port.failure?.end).toEqual({ kind: "lost" });
    expect(runEndWords(port.failure!.end, "Buffer", true).text).toBe(LOST);
    expect(port.running).toBeNull();
  });

  it.each([["the line is cut", cut], ["a proxy is busy", proxy(503)], ["a proxy gave up", proxy(502)]])(
    "over the start, where %s, and the run began: the recipe's runs have it, and it is followed", async (_name, start) => {
      answers = { start };
      const { outcome } = await run();
      expect(count("runs")).toBe(1);
      expect(count("start")).toBe(1);
      expect(outcome?.layerId).toBe("layer");
    });

  it("over the start, while the run is admitted for longer than a minute: it is waited for", async () => {
    answers = { start: cut, runs: () => listed(second() < 100 ? {} : { state: "running", jobId: "job" }) };
    await run(90);
    expect(port.running).toBe("Buffer");
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(count("layer")).toBe(1);
    expect(port.failure).toBeNull();
  });

  it("over the start, and the run was there and is gone: it was refused, and can be run again", async () => {
    answers = { start: cut, runs: () => listed(second() < 5 ? {} : null) };
    expect(await run()).toMatchObject({ said: KEPT, detail: null });
  });

  it("over the start, and the run stopped before it had a job: its own reason stands", async () => {
    answers = { start: cut, runs: () => listed({ state: "failed", stoppedBy: "name_taken", stoppedReason: "A table named “out” already exists." }) };
    expect((await run()).said).toBe("A table named “out” already exists.");
  });

  it("over the start, and a minute shows no run: nobody claims that nothing began", async () => {
    answers = { start: cut, runs: () => listed(null) };
    expect(await run()).toMatchObject({ said: OPEN, detail: "The server did not answer." });
    expect(count("start")).toBe(1);
  });

  it("over the start and for good: the run may be there", async () => {
    answers = { start: cut, runs: cut };
    expect((await run()).said).toBe(LOST);
  });

  it("for ten seconds after it finished: the dataset is asked for again and its layer made", async () => {
    let first: number | null = null;
    answers = { table: () => { first ??= second(); return second() < first + 10 ? cut() : good.table(); } };
    const { outcome, said } = await run();
    expect(said).toBeNull();
    expect(outcome?.layerId).toBe("layer");
  });

  it("over the layer: it is never asked for twice, and nobody claims to know", async () => {
    answers = { layer: cut };
    const { outcome, said } = await run();
    expect(said).toBe(UNKNOWN);
    expect(count("layer")).toBe(1);
    expect(outcome).toMatchObject({ rows: 3, spatial: true, layerId: null, notice: null, warnings: ["Positions may be off."] });
  });

  it("and the page's own session has ended: it says what the server said, and claims no loss", async () => {
    answers = { run: refusal("authentication_required", "Sign in to continue.", 401) };
    expect(await run()).toMatchObject({ said: "Buffer may still finish. Look in Data before you run it again.", detail: "Sign in to continue." });
    expect(count("run")).toBe(1);
  });
});

describe("the line hangs without breaking", () => {
  it("over the start: it is given up after the server's longest answer, never sent again, and the run is followed", async () => {
    answers = { start: hang };
    await run(LONGEST - 1);
    expect(port.running).toBe("Buffer");
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(count("start")).toBe(1);
    expect(count("layer")).toBe(1);
    expect(port.running).toBeNull();
  });

  it("over the layer: nobody claims to know, and it is never sent again", async () => {
    answers = { layer: hang };
    const { said } = await run(LONGEST + 20);
    expect(said).toBe(UNKNOWN);
    expect(count("layer")).toBe(1);
    expect(port.running).toBeNull();
  });

  it("over another change of the map: the layer waits behind it no longer, and is not sent later", async () => {
    let free = () => {};
    void sequence.enqueue(() => new Promise<void>((resolve) => { free = resolve; }));
    expect((await run(LONGEST + 20)).said).toBe(UNKNOWN);
    expect(port.running).toBeNull();
    await act(async () => { free(); await vi.advanceTimersByTimeAsync(1_000); });
    expect(count("layer")).toBe(0);
  });

  it("before anything runs: it can be run again", async () => {
    answers = { step: hang };
    expect((await run(LONGEST + 20)).said).toBe(KEPT);
    expect(count("start")).toBe(0);
  });
});

it("asks for nothing more once its editor was put away, and says nothing", async () => {
  endsAt = 30;
  await act(async () => {
    void port.author({ recipeId: null, recipeName: "Work", tool: "Buffer", onRecipe() {}, step: { operation: "buffer", parameters: {}, displayName: "Out", form: FORM, warnings: [] } });
    await vi.advanceTimersByTimeAsync(3_000);
    sequence.dispose();
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(count("layer")).toBe(0);
  expect(port.failure).toBeNull();
  expect(port.running).toBeNull();
});

describe("how long a failure stands", () => {
  const goesTo = async (openIn: number | null) => { await form.render(drawer(openIn)); };

  it("goes when the drawer it was seen in is closed, or shows another action", async () => {
    answers = { step: broke };
    await run();
    expect(port.failure?.tool).toBe("Buffer");
    await goesTo(null);
    expect(port.failure).toBeNull();
    await goesTo(2);
    await run();
    expect(port.failure).not.toBeNull();
    await goesTo(3);
    expect(port.failure).toBeNull();
  });

  it("waits for the next form when it came while the drawer was closed", async () => {
    endsAt = 5;
    await run(2);
    await goesTo(null);
    answers = { run: () => Response.json({ run: { state: "failed", error: { code: "internal", message: "An unexpected server error occurred." } } }) };
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(port.failure?.end.kind).toBe("failed");
    await goesTo(2);
    expect(port.failure?.end.kind).toBe("failed");
    await goesTo(null);
    expect(port.failure).toBeNull();
  });
});
