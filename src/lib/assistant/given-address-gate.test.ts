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
 * assistant stops with the whole address in its question, on every operation
 * that contacts one, and a call to the same operation that gives none is not
 * held up. The operations are found by their inputs, so a new one that takes
 * an address cannot arrive without this.
 */

const ORIGIN = "http://localhost:3201";
const PLACE = "https://files.example.org/city/parks.csv?from=notes&row=17";
const tool = (name: string) => buildTools().find((candidate) => candidate.name === name)!;

/** One call per operation that contacts the address it is given, and the
 * address its question must show. */
const CALLS: [name: string, args: Record<string, unknown>, shown: string][] = [
  ["add_basemap_style", { name: "Harbour", url: PLACE }, PLACE],
  ["create_postgis_connection", { name: "City", host: "db.example.org", port: 5433, database: "gis", username: "reader", password: "not-shown" },
    "postgres://reader@db.example.org:5433/gis"],
  ["import_table_from_url", { url: PLACE }, PLACE],
  ["inspect_basemap_style", { url: PLACE }, PLACE],
  ["update_map", { id: "m1", customBasemap: { url: PLACE } }, PLACE],
  ["update_postgis_connection", { id: "c1", url: "postgres://reader:not-shown@db.example.org/gis" }, "postgres://reader@db.example.org/gis"],
];

async function turn(name: string, args: Record<string, unknown>, context?: AssistantContext) {
  const pending = new PendingActionStore();
  const provider = stubProvider([{ text: "", toolCalls: [{ id: "call", name, args }] }, { text: "Done.", toolCalls: [] }]);
  const sent: { method: string; path: string; body: unknown }[] = [];
  const deps = { scope: testAccountScope(), baseUrl: ORIGIN, pending, autoCheck: false,
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const text = await request.text();
      sent.push({ method: request.method, path: new URL(request.url).pathname, body: text ? JSON.parse(text) : null });
      return Response.json({ editRevision: "r1" });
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
  it.each(CALLS)("%s stops with the whole address in its question and sends nothing", async (name, args, shown) => {
    const { question, sent } = await turn(name, args);
    expect(question, "the assistant asks").toBeDefined();
    if (question?.type !== "confirm_required") return;
    expect(question.confirmation?.target).toContain(shown);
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
/** The addresses an instance keeps for its own services. Saving one sends
 * them nothing, and the save asks first in words of its own. */
const KEPT_BY_THE_INSTANCE = "update_instance_settings";

describe("every operation that takes an address declares it", () => {
  const declared = (candidate: ToolDef) => [...(candidate.effects.givenAddress?.arguments ?? [])].sort();

  it("the declaration names exactly the inputs that hold one", () => {
    const taking = buildTools().map((candidate) => ({ candidate, paths: [...inputs(candidate.inputSchema)].filter(isAddress).sort() }))
      .filter(({ paths }) => paths.length > 0);
    expect(taking.map(({ candidate }) => candidate.name).sort()).toEqual([...CALLS.map(([name]) => name), KEPT_BY_THE_INSTANCE].sort());
    for (const { candidate, paths } of taking) {
      if (candidate.name === KEPT_BY_THE_INSTANCE) expect(candidate.confirm).toBe(true);
      else expect(declared(candidate), candidate.name).toEqual(paths);
    }
    expect(buildTools().filter((candidate) => candidate.effects.givenAddress).map((candidate) => candidate.name).sort()).toEqual(CALLS.map(([name]) => name).sort());
  });

  it("each asks, shows the address, and says it reaches outside", () => {
    for (const [name] of CALLS) {
      const candidate = tool(name);
      expect(candidate.confirm || candidate.confirmWhen === "when_address", name).toBe(true);
      expect(candidate.confirmation?.target, name).toContain("{address}");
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
