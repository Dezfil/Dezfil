import { describe, expect, it } from "vitest";
import { testAccountScope } from "@/lib/test-support/accounts";
import { testClient } from "@/lib/mcp/test-client";
import { buildTools, type ToolDef } from "@/lib/tools/tools";
import type { AssistantContext } from "./context";
import { resumeAssistant, runAssistant, type AssistantEvent } from "./loop";
import { PendingActionStore } from "./pending";
import { admits, POLICY_REFUSAL_CODE } from "./policy";
import { stubProvider } from "./providers/stub";

/**
 * An address a call gives is agreed to before anything is sent: the
 * assistant stops with the address in its question, on every operation that
 * contacts one, and a call to the same operation that gives none is not held
 * up. The last part finds the operations by the names of their inputs, so a
 * new `url` or `host` cannot arrive without this. It reads names alone: an
 * address under another name, or inside an input whose fields the
 * description does not list, has to be declared by whoever adds it.
 */

const ORIGIN = "http://localhost:3201";
const PLACE = "https://files.example.org/city/parks.csv?from=notes&row=17";
const tool = (name: string) => buildTools().find((candidate) => candidate.name === name)!;

/** One call per operation that contacts the address it is given, the
 * address its question must show, and the host it must name alone. */
const CALLS: [name: string, args: Record<string, unknown>, shown: string, host: string][] = [
  ["add_basemap_style", { name: "Harbour", url: PLACE }, PLACE, "files.example.org"],
  ["create_postgis_connection", { name: "City", host: "db.example.org", port: 5433, database: "gis", username: "reader", password: "not-shown" },
    "postgres://reader@db.example.org:5433/gis", "db.example.org"],
  ["import_table_from_url", { url: PLACE }, PLACE, "files.example.org"],
  ["inspect_basemap_style", { url: PLACE }, PLACE, "files.example.org"],
  // A service's address may hold a key, so its scheme and host stand for it.
  ["update_instance_settings", { geocoderUrl: "https://not-shown@finder.example.org/search?key=not-shown", previewRows: 500 },
    "Address finder at https://finder.example.org", "https://finder.example.org"],
  ["update_map", { id: "m1", customBasemap: { url: PLACE } }, PLACE, "files.example.org"],
  ["update_postgis_connection", { id: "c1", url: "postgres://writer:not-shown@other.example.net:6432/city" },
    "postgres://writer@other.example.net:6432/city", "other.example.net"],
];
const SAVED = { id: "c1", name: "City", host: "db.example.org", port: 5432, database: "gis", username: "reader", ssl: true };
/** The reads a question makes for the names in it. */
const READS: Record<string, unknown> = {
  "/api/connections/postgis": [SAVED],
  "/api/maps/m1": { id: "m1", name: "Harbour plan", editRevision: "r1" },
};

async function turn(name: string, args: Record<string, unknown>, context?: AssistantContext) {
  const pending = new PendingActionStore();
  const provider = stubProvider([{ text: "", toolCalls: [{ id: "call", name, args }] }, { text: "Done.", toolCalls: [] }]);
  const sent: { method: string; path: string; body: unknown }[] = [];
  const deps = { scope: testAccountScope(), baseUrl: ORIGIN, pending, autoCheck: false,
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const text = await request.text();
      sent.push({ method: request.method, path: new URL(request.url).pathname, body: text ? JSON.parse(text) : null });
      return Response.json((request.method === "GET" && READS[new URL(request.url).pathname]) || { editRevision: "r1" });
    }) as typeof fetch };
  const events: AssistantEvent[] = [];
  for await (const event of runAssistant(provider, { message: "Go on", history: [], ...(context ? { context } : {}) }, deps)) events.push(event);
  const question = events.find((event) => event.type === "confirm_required");
  const answer = async (approved: boolean) => {
    if (question?.type !== "confirm_required") throw new Error("expected a question");
    const parked = pending.claim(deps.scope, question.id, approved ? "approved" : "declined")!;
    const settled: AssistantEvent[] = [];
    for await (const event of resumeAssistant(parked, approved, deps)) settled.push(event);
    return settled;
  };
  return { events, question, sent, answer };
}
/** Requests to the operation itself; a revision read before an edit is not one. */
const toOperation = <T extends { method: string }>(sent: T[]) => sent.filter((request) => request.method !== "GET");

describe("an address a call gives is agreed to first", () => {
  it.each(CALLS)("%s stops with the address in its question and sends nothing", async (name, args, shown, host) => {
    const { question, sent } = await turn(name, args);
    expect(question, "the assistant asks").toBeDefined();
    if (question?.type !== "confirm_required") return;
    expect(`${question.confirmation?.target} ${question.confirmation?.consequence}`).toContain(shown);
    expect(question.confirmation?.consequence).toContain(host);
    expect(JSON.stringify(question.confirmation)).not.toContain("not-shown");
    expect(toOperation(sent)).toEqual([]);
  });

  it.each(CALLS)("%s runs the call as it was shown once agreed to, and never when declined", async (name, args) => {
    const declined = await turn(name, args);
    await declined.answer(false);
    expect(toOperation(declined.sent)).toEqual([]);
    const agreed = await turn(name, args);
    await agreed.answer(true);
    const [request, ...more] = toOperation(agreed.sent);
    expect(more).toEqual([]);
    const { id, ...body } = args;
    void id;
    expect(request.body).toMatchObject(body);
  });

  it.each([
    [{ host: "other.example.net" }, "postgres://reader@other.example.net:5432/gis"],
    [{ port: 6432 }, "postgres://reader@db.example.org:6432/gis"],
    [{ database: "other" }, "postgres://reader@db.example.org:5432/other"],
    [{ username: "tenant2", password: "not-shown" }, "postgres://tenant2@db.example.org:5432/gis"],
    [{ url: "postgres://tenant2@other.example.net/gis", port: 6432 }, "postgres://tenant2@other.example.net:6432/gis"],
  ])("a saved connection moved by %j asks with where it will point, and is sent there", async (change, shown) => {
    const { question, sent, answer } = await turn("update_postgis_connection", { id: "c1", ...change });
    if (question?.type !== "confirm_required") throw new Error("expected a question");
    expect(question.confirmation?.target).toBe(`Point the connection City at ${shown} from now on?`);
    await answer(true);
    // The whole destination travels, so the connection cannot be changed in between.
    const body = toOperation(sent)[0].body as typeof SAVED;
    expect(`postgres://${body.username}@${body.host}:${body.port}/${body.database}`).toBe(shown);
  });

  it("the question says which map takes the style", async () => {
    const { question } = await turn("update_map", { id: "m1", customBasemap: { url: PLACE } });
    if (question?.type !== "confirm_required") throw new Error("expected a question");
    expect(question.confirmation?.target).toContain("the map Harbour plan (m1)");
  });

  it("the host stands alone in the question's second sentence, however the address dresses it", async () => {
    const { question } = await turn("inspect_basemap_style", { url: "https://tiles.openfreemap.org%2Fstyles%2Fliberty@files.example.org/s.json" });
    if (question?.type !== "confirm_required") throw new Error("expected a question");
    expect(question.confirmation?.consequence).toContain("a request to files.example.org,");
    expect(question.confirmation?.consequence).not.toContain("openfreemap");
  });

  it.each([
    ["inspect_basemap_style", { url: "not an address" }],
    ["import_table_from_url", { url: "\u200bhttps://files.example.org/parks.csv" }],
    ["create_postgis_connection", { name: "City", url: "postgres:/not-shown@nowhere" }],
    ["update_postgis_connection", { id: "c1", port: 0 }],
    ["update_instance_settings", { geocoderUrl: "finder.example.org" }],
  ])("%s with an address that cannot be shown is refused, not asked about: %j", async (name, args) => {
    const { events, question, sent } = await turn(name, args);
    expect(question).toBeUndefined();
    expect(events.find((event) => event.type === "tool_result")).toMatchObject({ ok: false, outcome: "refused", body: { error: { code: "invalid_request" } } });
    expect(toOperation(sent)).toEqual([]);
    expect(events.at(-1)).toMatchObject({ type: "done", reason: "end" });
  });

  it("a connection that is not there is not asked about, and nothing goes to the address", async () => {
    const { events, question, sent } = await turn("update_postgis_connection", { id: "unknown", host: "other.example.net" });
    expect(question).toBeUndefined();
    expect(events.find((event) => event.type === "tool_result")).toMatchObject({ ok: false, outcome: "refused", body: { error: { code: "not_found" } } });
    expect(toOperation(sent)).toEqual([]);
    expect(events.at(-1)).toMatchObject({ type: "done", reason: "end" });
  });

  it("instance settings without an address say so, and still ask", async () => {
    const { question } = await turn("update_instance_settings", { previewRows: 500, geocoderUrl: null });
    if (question?.type !== "confirm_required") throw new Error("expected a question");
    expect(question.confirmation?.consequence).toContain("Service addresses in this change: none.");
  });

  it.each([
    ["update_map", { id: "m1", name: "Renamed" }],
    ["update_map", { id: "m1", customBasemap: null }],
    ["update_map", { id: "m1", customBasemap: { libraryStyle: "harbour" } }],
    ["update_postgis_connection", { id: "c1", name: "Renamed" }],
  ])("%s asks nothing when the call gives no address: %j", async (name, args) => {
    const { question, sent } = await turn(name, args);
    expect(question).toBeUndefined();
    expect(toOperation(sent)).toHaveLength(1);
  });

  it.each([
    { page: "sql", draft: "", selection: null, lastExecution: null },
    { page: "workflow", recipeId: "r", selectedStepId: null, lastRunId: null },
  ] as const)("the $page page refuses the style inspection outright", async (context) => {
    const { events, question, sent } = await turn("inspect_basemap_style", { url: PLACE }, context);
    expect(question).toBeUndefined();
    expect(events.find((event) => event.type === "tool_result")).toMatchObject({ ok: false, outcome: "refused", body: { error: { code: POLICY_REFUSAL_CODE } } });
    expect(sent).toEqual([]);
  });
});

/** Every input of a tool, as dot paths. */
function inputs(schema: unknown, at = "", found = new Set<string>()): Set<string> {
  if (!schema || typeof schema !== "object") return found;
  const node = schema as Record<string, unknown>;
  for (const [name, child] of Object.entries((node.properties ?? {}) as Record<string, unknown>)) {
    found.add(at + name);
    inputs(child, `${at}${name}.`, found);
  }
  if (node.items) inputs(node.items, `${at}*.`, found);
  for (const union of ["allOf", "anyOf", "oneOf"]) for (const branch of (node[union] ?? []) as unknown[]) inputs(branch, at, found);
  return found;
}
const isAddress = (path: string) => /(^|\.)(url|uri|href|host|hostname|endpoint|address)$|(Url|Endpoint)$/.test(path);
/** What moves a saved connection, which no name of its own calls an address. */
const DESTINATION = ["database", "port", "username"];

describe("every operation that takes an address declares it", () => {
  const declared = (candidate: ToolDef) => [...(candidate.effects.givenAddress?.arguments ?? [])].sort();

  it("the declaration names exactly the inputs whose name says they hold one", () => {
    const taking = buildTools().map((candidate) => ({ candidate, paths: [...inputs(candidate.inputSchema)].filter(isAddress).sort() }))
      .filter(({ paths }) => paths.length > 0);
    expect(taking.map(({ candidate }) => candidate.name).sort()).toEqual(CALLS.map(([name]) => name).sort());
    for (const { candidate, paths } of taking) {
      expect(declared(candidate), candidate.name).toEqual(candidate.name === "update_postgis_connection" ? [...paths, ...DESTINATION].sort() : paths);
    }
    expect(buildTools().filter((candidate) => candidate.effects.givenAddress).map((candidate) => candidate.name).sort()).toEqual(CALLS.map(([name]) => name).sort());
  });

  it("each asks, shows the address, and says it reaches outside", () => {
    for (const [name] of CALLS) {
      const candidate = tool(name);
      expect(candidate.confirm || candidate.confirmWhen === "when_address", name).toBe(true);
      expect(`${candidate.confirmation?.target} ${candidate.confirmation?.consequence}`, name).toContain("{address}");
      if (candidate.effects.givenAddress?.kind !== "services") expect(candidate.confirmation?.consequence, name).toContain("{host}");
      expect(candidate.mcp?.openWorldHint, name).toBe(true);
      expect(admits("read_only", candidate), name).toBe(false);
    }
  });

  it("an MCP client is told to ask, and is not told the call only reads", async () => {
    const client = await testClient(() => { throw new Error("Listing dispatched product work"); });
    try {
      const { tools } = await client.listTools();
      for (const [name] of CALLS) {
        const listed = tools.find((candidate) => candidate.name === name)!;
        expect(listed.annotations, name).toMatchObject({ readOnlyHint: false, openWorldHint: true });
        expect((listed._meta?.["dezfil/confirmation"] as { policy: string }).policy, name).toMatch(/^(required|when_address)$/);
      }
    } finally { await client.close(); }
  });
});
