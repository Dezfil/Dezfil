// The picture script's parts that need no browser: the manifest it writes
// (a file replaced only when its bytes changed, a row's version and date
// moving only with its file), its scene list and the names of a scene's two
// takes, the theme a take's browser starts in, the WebP header it reads back,
// the catalogue folder it serves the Templates page from and the scripted
// model the assistant scenes talk to.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, describe, expect, it, vi } from "vitest";
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore: plain-JS scripts, no declaration files on purpose.
import { FRAME, RECORDING_MAX_SECONDS, THEMES, darkTake, isDarkTake, lightTake, takeFile, takeTheme, webmInfo, webpSize } from "../../scripts/docs-media.mjs";
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore: as above.
import { CADENCE, THEME_STORAGE_KEY, bundledFfmpeg, cropRectangle, encodeWebm, themeStorage } from "../../scripts/docs-pictures-capture.mjs";
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore: as above.
import { manifestText, planRun } from "../../scripts/docs-pictures-manifest.mjs";
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore: as above.
import { BAND_CHOICE_KEY, DEFAULT_LOOK, MEMBER_STATES, SCENES, SQL_STORAGE_KEYS, STATES, STATE_SEEDING } from "../../scripts/docs-pictures-scenes.mjs";
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore: as above.
import { ASSISTANT_MAP, BIG_CITIES, FIRST_MAP, MEMBER_MAPS, freePort, makeScratch, runWorkflow, seedAssistantMap, seedFirstMap, seedMember, seedSelfHost, seedUseMaps, seedUseShare, seedWorkflow, startServer, writeCatalogue, SELF_HOST } from "../../scripts/docs-pictures-instance.mjs";
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore: as above.
import { ASSISTANT_MESSAGES, PROPOSED_QUERY, SCRIPTED_KEY, assistantEnvironment, replyEvents, scriptedReply, startScriptedModel } from "../../scripts/docs-pictures-assistant.mjs";
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore: as above.
import { placeOf } from "../../scripts/docs-contract.mjs";
import OpenAI from "openai";
import { defaultOutputName } from "@/components/builder/drawer/operation-form";
import { assistantAvailability } from "@/lib/assistant/config";
import { openaiProvider } from "@/lib/assistant/providers/openai";
import { resolveBoolean } from "@/lib/settings/resolver";
import { defaultLook } from "@/lib/look";
import { buildTools } from "@/lib/tools/tools";
import { findOperation } from "@/lib/operations/catalog";
import { pictureRendererAvailable } from "@/lib/pictures/renderer";
import { parseIndex } from "@/lib/templates/catalogue";
import { webm } from "../../test-support/media-fixtures";

type Row = Record<string, unknown> & { file: string; scene: string };
type Scene = { id: string; file: string; kind: string; state: string; pages: string[]; map?: boolean; crop?: { selector: string | string[]; margin?: number }; poster?: string; steps?: { hold: number }[] };
const scenes = SCENES as Scene[];

const scratch = mkdtempSync(join(tmpdir(), "dezfil-docs-pictures-test-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const bytes = (text: string) => Buffer.from(text);
const item = (scene: string, file: string, content: string, extra: Record<string, unknown> = {}) =>
  ({ scene, kind: "picture", theme: file.includes(".dark.") ? "dark" : "light", file, bytes: bytes(content), width: 10, height: 20, ...extra });
const listed = [{ id: "one" }, { id: "two" }, { id: "three" }];
const earlier = { version: "0.0.9", date: "2026-01-02" };
const now = { version: "0.1.0", date: "2026-10-17" };

describe("the manifest the picture script writes", () => {
  const before = {
    rows: [
      { file: "use/one.webp", scene: "one", kind: "picture", theme: "light", ...earlier, width: 10, height: 20, bytes: 3 },
      { file: "use/two.webp", scene: "two", kind: "picture", theme: "light", ...earlier, width: 10, height: 20, bytes: 3 },
    ],
  };
  const disk: Record<string, Buffer> = { "use/one.webp": bytes("one"), "use/two.webp": bytes("two") };
  const current = (file: string) => disk[file] ?? null;

  it("changes no file and no row when every picture came out the same", () => {
    const plan = planRun({ manifest: before, captured: [item("one", "use/one.webp", "one"), item("two", "use/two.webp", "two")], current, scenes: listed, ...now });
    expect(plan.writes).toEqual([]);
    expect(plan.removes).toEqual([]);
    expect(manifestText(plan.manifest)).toBe(manifestText(before));
  });

  it("replaces only the file whose bytes changed, and moves only its row's version and date", () => {
    const plan = planRun({ manifest: before, captured: [item("one", "use/one.webp", "one, relabelled"), item("two", "use/two.webp", "two")], current, scenes: listed, ...now });
    expect(plan.writes.map((w: { file: string }) => w.file)).toEqual(["use/one.webp"]);
    expect(plan.manifest.rows).toEqual([
      { file: "use/one.webp", scene: "one", kind: "picture", theme: "light", ...now, width: 10, height: 20, bytes: 15 },
      before.rows[1],
    ]);
  });

  it("writes a scene's dark take as a row of its own with its theme, beside the light take's", () => {
    const plan = planRun({
      manifest: before,
      captured: [item("one", "use/one.webp", "one"), item("one", "use/one.dark.webp", "one, dark"), item("two", "use/two.webp", "two")],
      current, scenes: listed, ...now,
    });
    expect(plan.writes.map((w: { file: string }) => w.file)).toEqual(["use/one.dark.webp"]);
    expect(plan.manifest.rows.map((row: Row) => [row.file, row.theme, row.version])).toEqual([
      ["use/one.dark.webp", "dark", now.version],
      ["use/one.webp", "light", earlier.version],
      ["use/two.webp", "light", earlier.version],
    ]);
  });

  it("writes a new file with today's version and date, rows in file order, crop and recording fields last", () => {
    const plan = planRun({
      manifest: null,
      captured: [
        item("two", "start/two.webm", "loop", { kind: "recording", length: 4.2, poster: "start/two-poster.webp" }),
        item("one", "use/one.webp", "crop", { crop: { x: 1, y: 2, width: 5, height: 10 } }),
      ],
      current: () => null, scenes: listed, ...now,
    });
    expect(plan.writes).toHaveLength(2);
    expect(plan.manifest.rows.map((row: Row) => Object.keys(row))).toEqual([
      ["file", "scene", "kind", "theme", "version", "date", "width", "height", "bytes", "length", "poster"],
      ["file", "scene", "kind", "theme", "version", "date", "width", "height", "bytes", "crop"],
    ]);
  });

  it("removes the file and row of a scene that left the list, and of a file a scene no longer makes", () => {
    const plan = planRun({ manifest: before, captured: [item("one", "use/one-renamed.webp", "one")], current, scenes: [{ id: "one" }], ...now });
    expect(plan.removes).toEqual(["use/one.webp", "use/two.webp"]);
    expect(plan.manifest.rows.map((row: Row) => row.file)).toEqual(["use/one-renamed.webp"]);
  });

  it("keeps a file a renamed scene still makes, under the new scene, with its version and date", () => {
    const renamed = { rows: [{ ...before.rows[0], scene: "one-before" }, before.rows[1]] };
    const plan = planRun({ manifest: renamed, captured: [item("one", "use/one.webp", "one"), item("two", "use/two.webp", "two")], current, scenes: [{ id: "one" }, { id: "two" }], ...now });
    expect(plan.removes).toEqual([]);
    expect(plan.writes).toEqual([]);
    expect(plan.manifest).toEqual(before);
  });

  it("keeps the rows of the scenes a partial run did not take", () => {
    const plan = planRun({ manifest: before, captured: [item("one", "use/one.webp", "one")], current, scenes: [{ id: "one" }], partial: true, ...now });
    expect(plan.removes).toEqual([]);
    expect(plan.manifest).toEqual(before);
  });
});

describe("the scene list", () => {
  it("names each scene once, in a known state and kind, with a light take and a dark take the page contract places under docs/images/", () => {
    expect(new Set(scenes.map((s) => s.id)).size).toBe(scenes.length);
    for (const scene of scenes) {
      expect(STATES).toContain(scene.state);
      expect(["still", "recording"]).toContain(scene.kind);
      expect(isDarkTake(scene.file)).toBe(false);
      for (const theme of THEMES) expect(placeOf(`docs/images/${takeFile(scene.file, theme)}`).kind).toBe(scene.kind === "still" ? "picture" : "recording");
      expect(scene.pages.length).toBeGreaterThan(0);
    }
  });

  it("holds at least one full-frame still and one declared crop", () => {
    expect(scenes.some((s) => s.kind === "still" && !s.crop)).toBe(true);
    expect(scenes.some((s) => s.kind === "still" && s.crop)).toBe(true);
  });

  it("holds at least one recording with a poster, each within eight seconds by its frame count", () => {
    const recordings = scenes.filter((s) => s.kind === "recording");
    expect(recordings.length).toBeGreaterThan(0);
    for (const scene of recordings) {
      expect(isDarkTake(scene.poster!)).toBe(false);
      for (const theme of THEMES) expect(placeOf(`docs/images/${takeFile(scene.poster, theme)}`).kind).toBe("picture");
      const frames = scene.steps!.reduce((sum, step) => sum + step.hold, 0);
      expect(frames / CADENCE).toBeLessThanOrEqual(RECORDING_MAX_SECONDS);
    }
  });

  it("takes the first-run setup card before any account exists", () => {
    expect(scenes.find((s) => s.id === "setup-card")?.state).toBe("fresh");
    expect(STATES.indexOf("fresh")).toBeLessThan(STATES.indexOf("seeded"));
  });

  it("takes the first map's scenes after every seeded scene, so no seeded picture shows the first map", () => {
    expect(STATES.slice(0, 3)).toEqual(["fresh", "seeded", "first-map"]);
    const firstMap = scenes.filter((s) => s.state === "first-map");
    expect(firstMap.length).toBeGreaterThan(0);
    for (const scene of firstMap) {
      expect(scene.pages).toContain("docs/start/first-map.md");
      expect(scene.map).toBe(true);
    }
  });

  it("takes the Use Dezfil scenes on data and maps, then those on sharing, after every other page's but Self-host's, so what they change as they open reaches no other page's picture (the README shows one of them)", () => {
    expect(STATES.slice(-3, -1)).toEqual(["use-maps", "use-share"]);
    expect(STATE_SEEDING["use-maps"]).toBe(seedUseMaps);
    expect(STATE_SEEDING["use-share"]).toBe(seedUseShare);
    for (const state of ["use-maps", "use-share"]) {
      const taken = scenes.filter((s) => s.state === state);
      expect(taken.length).toBeGreaterThan(0);
      for (const scene of taken) {
        expect(scene.file.startsWith("use/")).toBe(true);
        for (const page of scene.pages) expect(page.startsWith("docs/use/") || (page === "README.md" && scene.id === "build-a-map-hex-bins")).toBe(true);
      }
    }
  });

  it("takes the Self-host scenes last, as the admin, on the people the states before made and the two its seeding adds", () => {
    expect(STATES.at(-1)).toBe("self-host");
    expect(MEMBER_STATES).not.toContain("self-host");
    expect(STATE_SEEDING["self-host"]).toBe(seedSelfHost);
    const taken = scenes.filter((s) => s.state === "self-host");
    expect(taken.map((s) => s.id)).toEqual(["users-list", "what-leaves-the-instance-data-services"]);
    for (const scene of taken) {
      expect(scene.file.startsWith("self-host/")).toBe(true);
      expect(scene.map).toBeUndefined();
      for (const page of scene.pages) expect(page.startsWith("docs/self-host/")).toBe(true);
    }
  });

  it("adds one invited person and one deactivated before using the link, through the users operations", async () => {
    const calls: string[] = [];
    const admin = async (method: string, path: string, options: { body?: Record<string, unknown> } = {}) => {
      calls.push(`${method} ${path} ${JSON.stringify(options.body ?? {})}`);
      if (method === "POST") return { status: 201, json: { account: { id: options.body?.name === SELF_HOST.deactivated.name ? "u/2" : "u1", status: "invited" }, signInUrl: "http://x/accept#secret=s", expiresAt: "t" } };
      return { status: 200, json: { account: { id: "u/2", status: "deactivated" } } };
    };
    await seedSelfHost(admin);
    expect(calls).toEqual([
      `POST /api/users ${JSON.stringify(SELF_HOST.invited)}`,
      `POST /api/users ${JSON.stringify(SELF_HOST.deactivated)}`,
      'PATCH /api/users/u%2F2 {"status":"deactivated"}',
    ]);
  });

  it("makes each state after the seeded one from the state before it, the first map by its own seeding", () => {
    expect(new Set(STATES).size).toBe(STATES.length);
    for (const state of Object.keys(STATE_SEEDING)) expect(STATES.indexOf(state)).toBeGreaterThan(STATES.indexOf("seeded"));
    expect(STATE_SEEDING["first-map"]).toBe(seedFirstMap);
  });

  it("takes the SQL workspace's scenes after the first map in a state of their own, each starting without the draft and history the app keeps", () => {
    expect(STATES.indexOf("sql")).toBeGreaterThan(STATES.indexOf("first-map"));
    const sql = scenes.filter((s) => s.state === "sql");
    expect(sql.length).toBeGreaterThan(0);
    for (const scene of sql) expect(scene.pages).toEqual(["docs/use/sql.md"]);
    // The keys the app writes; if it moves them, a scene would inherit the
    // draft of the one before it, and this fails first.
    const storage = readFileSync("src/components/sql/sql-storage.ts", "utf8");
    for (const key of SQL_STORAGE_KEYS) expect(storage).toContain(`"${key}"`);
  });

  it("takes the Workflows page's scenes on its workflow made and never run, then after its run", () => {
    expect(STATES.slice(STATES.indexOf("sql") + 1, STATES.indexOf("sql") + 3)).toEqual(["workflow", "workflow-run"]);
    expect(STATE_SEEDING.workflow).toBe(seedWorkflow);
    expect(STATE_SEEDING["workflow-run"]).toBe(runWorkflow);
    const workflow = scenes.filter((s) => s.state === "workflow" || s.state === "workflow-run");
    expect(new Set(workflow.map((s) => s.state))).toEqual(new Set(["workflow", "workflow-run"]));
    for (const scene of workflow) expect(scene.pages).toEqual(["docs/use/workflows.md"]);
    // The band's choice is the app's own key; if it moves, the canvas scene
    // would open the band the scene before it chose, and this fails first.
    expect(readFileSync("src/components/workflow-canvas/band-store.ts", "utf8")).toContain(`const KEY = "${BAND_CHOICE_KEY}";`);
  });

  it("names the workflow's datasets as the canvas names them by default, so its pictures show what the page's steps make", () => {
    const { filter, cells } = BIG_CITIES;
    expect(filter.parameters.input).toBe(FIRST_MAP.layer);
    expect(filter.parameters.name).toBe(defaultOutputName(findOperation(filter.operation), filter.parameters.input, () => false));
    expect(cells.parameters.input).toBe(filter.parameters.name);
    expect(cells.parameters.name).toBe(defaultOutputName(findOperation(cells.operation), cells.parameters.input, () => false));
  });
});

describe("the assistant scenes", () => {
  it("are taken on The assistant's page after the workflow has run, on a map of their own beside the first map", () => {
    expect(STATES.indexOf("assistant")).toBeGreaterThan(STATES.indexOf("workflow-run"));
    expect(STATE_SEEDING.assistant).toBe(seedAssistantMap);
    expect(ASSISTANT_MAP.name).not.toBe(FIRST_MAP.name);
    const assistant = scenes.filter((s) => s.state === "assistant");
    expect(assistant.map((s) => s.id)).toEqual(["assistant-builder", "assistant-confirm", "assistant-sql", "assistant-workflow"]);
    for (const scene of assistant) expect(scene.pages).toEqual(["docs/use/assistant.md"]);
    // The two on the map builder draw the basemap; the SQL page and the
    // canvas draw no map in their pane.
    expect(assistant.filter((s) => s.map === true).map((s) => s.id)).toEqual(["assistant-builder", "assistant-confirm"]);
  });

  it("send the messages the page gives as its examples", () => {
    const page = readFileSync("docs/use/assistant.md", "utf8");
    for (const message of [ASSISTANT_MESSAGES.color, ASSISTANT_MESSAGES.count]) expect(page).toContain(`\`${message}\``);
  });

  it("point the instance at the scripted model, which it reads as an OpenAI assistant on no provider's key, with no automatic map check", () => {
    const env = assistantEnvironment("http://127.0.0.1:41234");
    expect(assistantAvailability(env)).toMatchObject({ enabled: true, provider: "openai" });
    expect(env.OPENAI_API_KEY).toBe(SCRIPTED_KEY);
    vi.stubEnv("DEZFIL_ASSISTANT_AUTO_CHECK", env.DEZFIL_ASSISTANT_AUTO_CHECK);
    vi.stubEnv("OPENAI_BASE_URL", env.OPENAI_BASE_URL);
    try {
      expect(resolveBoolean("assistantAutoCheck")).toBe(false);
      // The adapter makes its client from the key alone, so the address is
      // the one the client library reads from the environment.
      expect(new OpenAI({ apiKey: SCRIPTED_KEY }).baseURL).toBe("http://127.0.0.1:41234/v1");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("ask for actions the instance offers: deleting the dataset waits at a card that names it as the call does, the paint and the layer change do not wait", () => {
    const tools = new Map(buildTools().map((tool) => [tool.name, tool]));
    expect(tools.get("compute_fill")?.confirm).toBe(false);
    expect(tools.get("update_layer")?.confirm).toBe(false);
    const remove = tools.get("delete_table");
    expect(remove?.confirm).toBe(true);
    // The card names the table as the call does, the same on every
    // run, and never by an identity the run makes.
    expect(remove?.confirmation).toMatchObject({ target: "Delete {target}?", subject: { argument: "name", name: "qualifiedName", identity: "qualifiedName" } });
  });

  it("hold steady the action time the pane shows, under the name the pane reads it by", () => {
    expect(readFileSync("src/components/builder/assistant/record-projection.ts", "utf8")).toMatch(/event\.elapsedMs[\s\S]*action\.elapsedMs/);
  });
});

describe("the settings scenes", () => {
  it("are taken on Your settings' page in a state of their own, signed in as the second account, a member", () => {
    expect(STATES.indexOf("member")).toBeGreaterThan(STATES.indexOf("seeded"));
    expect(MEMBER_STATES).toEqual(["member"]);
    expect(STATE_SEEDING.member).toBe(seedMember);
    const settings = scenes.filter((s) => s.state === "member");
    expect(settings.map((s) => s.id)).toEqual(["settings-appearance", "settings-look-harbor", "settings-maps-list", "settings-account"]);
    for (const scene of settings) {
      expect(scene.pages).toEqual(["docs/use/settings.md"]);
      expect(scene.map).toBeUndefined();
    }
  });

  it("start each take from Dezfil's default look, every pick at its first choice", () => {
    expect(DEFAULT_LOOK).toEqual(defaultLook());
  });

  it("show the member's own maps: the three shipped templates copied with the member's token, one of them published", async () => {
    const calls: string[] = [];
    const maps = [
      { id: "m1", name: "Forty years of big earthquakes" },
      { id: "m2", name: MEMBER_MAPS.published },
      { id: "m3", name: "Health access in Rwanda" },
    ];
    const member = async (method: string, path: string, options: { basis?: { editRevision: string } } = {}) => {
      calls.push(`${method} ${path}${options.basis ? ` @${options.basis.editRevision}` : ""}`);
      if (path === "/api/templates") return { status: 200, json: { templates: ["a", "b", "c"].map((id) => ({ id, origin: "shipped" })).concat({ id: "d", origin: "downloaded" }) } };
      if (path.endsWith("/copy")) return { status: 201, json: {} };
      if (path === "/api/maps") return { status: 200, json: maps };
      if (method === "GET") return { status: 200, json: { id: "m2", editRevision: "r7" } };
      return { status: 201, json: {} };
    };
    const first = async () => { throw new Error("The member's work is made with the member's own client."); };
    await seedMember(first, "/nowhere", { member: { api: member } });
    expect(calls).toEqual([
      "GET /api/templates",
      "POST /api/templates/a/copy", "POST /api/templates/b/copy", "POST /api/templates/c/copy",
      "GET /api/maps",
      "GET /api/maps/m2",
      "POST /api/maps/m2/publish @r7",
    ]);
  });
});

describe("the scripted model", () => {
  const user = (content: string) => ({ role: "user", content });
  const grounded = (style: Record<string, unknown>) => user(`Instance grounding (data):\n${JSON.stringify({ context: { page: "builder", mapId: "m1", selectedLayerId: "l1" }, map: { id: "m1", layers: { items: [{ id: "l1", style }] } } })}`);
  const call = (name: string, id: string) => ({ type: "function_call", call_id: id, name, arguments: "{}" });
  const output = (id: string, body: unknown) => ({ type: "function_call_output", call_id: id, output: JSON.stringify(body) });
  const style = { fill: { type: "constant" }, pointRadius: 4 };
  const fill = { type: "classified", attribute: "population" };
  const asked = [grounded(style), user(ASSISTANT_MESSAGES.color)];
  const painted = [...asked, call("compute_fill", "c1"), output("c1", fill)];

  it("colors the selected layer in steps: the paint, then the layer's own style with it, then the reply", () => {
    expect(scriptedReply({ input: asked })).toEqual({ calls: [{ name: "compute_fill", args: { id: "l1", attribute: "population", method: "quantile", classes: 5 } }] });
    expect(scriptedReply({ input: painted })).toEqual({ calls: [{ name: "update_layer", args: { id: "l1", style: { ...style, fill } } }] });
    const done = [...painted, call("update_layer", "c2"), output("c2", { id: "l1" })];
    expect(scriptedReply({ input: done }).text).toMatch(/^The cities are colored by population/);
  });

  it("goes no further than an action the instance refused", () => {
    const refused = [...asked, call("compute_fill", "c1"), output("c1", { error: { code: "invalid_request" } })];
    expect(() => scriptedReply({ input: refused })).toThrow(/compute_fill answered/);
  });

  it("proposes the query in a SQL block, and asks once to delete the dataset", () => {
    expect(scriptedReply({ input: [user(ASSISTANT_MESSAGES.count)] }).text).toContain(`\`\`\`sql\n${PROPOSED_QUERY}\n\`\`\``);
    expect(scriptedReply({ input: [user(ASSISTANT_MESSAGES.remove)] })).toEqual({ calls: [{ name: "delete_table", args: { name: "world_cities" } }] });
    expect(() => scriptedReply({ input: [user(ASSISTANT_MESSAGES.remove), call("delete_table", "c1"), output("c1", {})] })).toThrow(/no reply/);
  });

  it("answers the last message, whatever the conversation said before it, and nothing it was not given", () => {
    const earlier = [user(ASSISTANT_MESSAGES.color), { role: "assistant", content: "Done." }, user(ASSISTANT_MESSAGES.count)];
    expect(scriptedReply({ input: earlier }).text).toContain(PROPOSED_QUERY);
    expect(() => scriptedReply({ input: [user("Hello")] })).toThrow(/no reply/);
  });

  it("streams a reply as the provider's events: the text, then the completed response with the text and the actions", () => {
    const events = replyEvents({ text: "Hi", calls: [{ name: "x", args: { a: 1 } }] }).trim().split("\n\n").map((line: string) => JSON.parse(line.slice("data: ".length)));
    expect(events.map((event: { type: string }) => event.type)).toEqual(["response.output_text.delta", "response.completed"]);
    expect(events[1].response.status).toBe("completed");
    expect(events[1].response.output.map((item: { type: string }) => item.type)).toEqual(["message", "function_call"]);
    expect(JSON.parse(events[1].response.output[1].arguments)).toEqual({ a: 1 });
  });

  it("is read by the instance's own OpenAI adapter: the text it proposes and the action it asks for", async () => {
    const model = await startScriptedModel();
    vi.stubEnv("OPENAI_BASE_URL", `${model.url}/v1`);
    try {
      const options = { system: "", tools: [], history: [] };
      const proposal = await openaiProvider(SCRIPTED_KEY, "scripted").exchange(options).send(ASSISTANT_MESSAGES.count);
      expect(proposal.text).toContain(PROPOSED_QUERY);
      expect(proposal.toolCalls).toEqual([]);
      const removal = await openaiProvider(SCRIPTED_KEY, "scripted").exchange(options).send(ASSISTANT_MESSAGES.remove);
      expect(removal.toolCalls).toEqual([{ id: expect.any(String), name: "delete_table", args: { name: "world_cities" } }]);
      expect(model.problems).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
      await model.stop();
    }
  });

  it("names what it was asked and could not answer, and refuses it", async () => {
    const model = await startScriptedModel();
    try {
      const refused = await fetch(`${model.url}/v1/responses`, { method: "POST", body: JSON.stringify({ input: [user("Hello")] }) });
      expect(refused.status).toBe(500);
      await refused.text();
      const elsewhere = await fetch(`${model.url}/v1/models`);
      expect(elsewhere.status).toBe(404);
      await elsewhere.text();
      expect(model.problems).toEqual([expect.stringMatching(/no reply to "Hello"/), "GET /v1/models"]);
    } finally {
      await model.stop();
    }
  });
});

describe("a scene's two takes", () => {
  it("are the light theme then the dark theme, the dark take beside the light one with .dark before the extension", () => {
    expect(THEMES).toEqual(["light", "dark"]);
    expect(darkTake("use/templates.webp")).toBe("use/templates.dark.webp");
    expect(darkTake("use/templates-search.webm")).toBe("use/templates-search.dark.webm");
    expect(lightTake("use/templates.dark.webp")).toBe("use/templates.webp");
    expect(takeFile("start/setup-card.webp", "light")).toBe("start/setup-card.webp");
    expect(takeFile("start/setup-card.webp", "dark")).toBe("start/setup-card.dark.webp");
    expect([takeTheme("use/a.webp"), takeTheme("use/a.dark.webm"), takeTheme("use/dark.webp")]).toEqual(["light", "dark", "light"]);
  });

  it("start their browser with the choice the app's theme switch stores, which its boot script reads before first paint", () => {
    // The key and value the app writes and reads; if the app moves them, the
    // dark take would come out light, and this fails first.
    expect(readFileSync("src/components/theme.tsx", "utf8")).toContain(`const THEME_STORAGE_KEY = "${THEME_STORAGE_KEY}";`);
    expect(readFileSync("src/app/document.tsx", "utf8")).toContain(`localStorage.getItem("${THEME_STORAGE_KEY}")==="dark"`);
    const origin = "http://127.0.0.1:3250";
    expect(themeStorage(origin, "light")).toEqual({ cookies: [], origins: [] });
    expect(themeStorage(origin, "dark")).toEqual({ cookies: [], origins: [{ origin, localStorage: [{ name: THEME_STORAGE_KEY, value: "dark" }] }] });
    expect(() => themeStorage(origin, "dusk")).toThrow(/no theme dusk/);
  });
});

describe("the WebP header", () => {
  it.each([
    ["lossy", { quality: 80 }, 3],
    ["lossless", { lossless: true }, 3],
    ["extended", { quality: 80, alphaQuality: 100 }, 4],
  ] as const)("reads the canvas of a %s file", async (_, options, channels) => {
    const file = await sharp({ create: { width: FRAME.width + 3, height: 7, channels, background: { r: 1, g: 2, b: 3, alpha: 0.5 } } }).webp(options).toBuffer();
    expect(webpSize(file)).toEqual({ width: FRAME.width + 3, height: 7 });
  });

  it("reads nothing from a file that is not WebP", () => {
    expect(webpSize(Buffer.from("RIFF0000WAVEfmt ................"))).toBeNull();
  });
});

describe("the WebM header", () => {
  it("reads the video's size and the segment's length", () => {
    expect(webmInfo(webm())).toEqual({ width: 2880, height: 1800, length: 5, codec: "V_VP8" });
    expect(webmInfo(webm({ duration: 4300, width: 874, height: 912 }))).toMatchObject({ width: 874, height: 912, length: 4.3 });
  });

  it("reads a segment whose size is left unknown, as a stream writes it", () => {
    expect(webmInfo(webm({ unknownSegment: true }))).toMatchObject({ width: 2880, length: 5 });
  });

  it("reads nothing from a file that is not WebM or has no length", () => {
    expect(webmInfo(webm({ docType: "matroska" }))).toBeNull();
    expect(webmInfo(webm({ duration: null }))).toBeNull();
    expect(webmInfo(Buffer.from("not a recording"))).toBeNull();
  });
});

const ffmpeg = (() => { try { return bundledFfmpeg() as string; } catch { return null; } })();

describe("a scene's crop", () => {
  type Box = { x: number; y: number; width: number; height: number };
  // A page that knows the boxes of a few elements, as a browser lays them out.
  const page = (boxes: Record<string, Box>) => ({
    locator: (selector: string) => ({ first: () => ({ boundingBox: async () => boxes[selector] ?? null }) }),
  });

  it("frames one element with its margin in whole CSS pixels, clamped to the frame", async () => {
    const rectangle = await cropRectangle(page({ "#a": { x: 10.5, y: 20.2, width: 100, height: 50 } }), { selector: "#a", margin: 24 });
    expect(rectangle).toEqual({ x: 0, y: 0, width: 135, height: 95 });
  });

  it("frames several elements together: the box around all of them, with the margin", async () => {
    const boxes = { "#bar": { x: 800, y: 12, width: 600, height: 40 }, "#panel": { x: 1100, y: 60, width: 300, height: 220 } };
    expect(await cropRectangle(page(boxes), { selector: ["#bar", "#panel"], margin: 24 })).toEqual({ x: 776, y: 0, width: 648, height: 304 });
    expect(await cropRectangle(page(boxes), { selector: ["#panel"], margin: 24 })).toEqual({ x: 1076, y: 36, width: 348, height: 268 });
  });

  it("names the element it cannot find", async () => {
    await expect(cropRectangle(page({ "#bar": { x: 0, y: 0, width: 10, height: 10 } }), { selector: ["#bar", "#panel"] })).rejects.toThrow("#panel is not on the page");
  });
});

describe("the recording encoder", () => {
  it.skipIf(!ffmpeg)("writes the same bytes for the same frames, as long as the frames say (needs npx playwright install ffmpeg)", async () => {
    const frame = (r: number) => sharp({ create: { width: 64, height: 48, channels: 3, background: { r, g: 120, b: 90 } } }).png().toBuffer();
    const [a, b] = await Promise.all([frame(20), frame(220)]);
    const frames = [...Array(7).fill(a), ...Array(6).fill(b)];
    const one = await encodeWebm(frames, join(scratch, "one.webm"));
    const two = await encodeWebm(frames, join(scratch, "two.webm"));
    expect(Buffer.compare(one, two)).toBe(0);
    expect(webmInfo(one)).toEqual({ width: 64, height: 48, length: 13 / CADENCE, codec: "V_VP9" });
    expect(one.toString("latin1")).not.toMatch(/Lavf\d|Lavc\d|libvpx v/);
  });
});

describe("the catalogue folder", () => {
  it("lists the shipped templates, read by the server's own index parser, with nothing to download", async () => {
    const folder = mkdtempSync(join(scratch, "catalogue-"));
    const ids = await writeCatalogue(process.cwd(), folder);
    const shipped = JSON.parse(readFileSync("templates/index.json", "utf8")).templates.map((t: { id: string }) => t.id);
    expect(ids).toEqual(shipped);
    const entries = parseIndex(readFileSync(join(folder, "index.json"), "utf8"), { kind: "folder", folder, source: "environment" });
    expect(entries.map((e) => e.facts.id)).toEqual(shipped);
    for (const entry of entries) {
      expect(readFileSync(entry.pictureAddresses.light).subarray(1, 4).toString()).toBe("PNG");
      expect(entry.archive.startsWith(folder)).toBe(true);
    }
  });
});

describe("the picture script's server", () => {
  // A stand-in checkout whose server starts, records its process id in the
  // data directory and then never answers: the script must stop it before
  // giving up, or it outlives the scratch folder it was started over.
  const root = mkdtempSync(join(scratch, "checkout-"));
  mkdirSync(join(root, "scripts"));
  mkdirSync(join(root, "node_modules/next/dist/bin"), { recursive: true });
  writeFileSync(join(root, "scripts/ingress-preload.mjs"), "");
  writeFileSync(join(root, "scripts/docs-pictures-observer.mjs"), "");
  // With a file named "answer" in the data directory it does answer the
  // health check, but the empty observer never writes the request file.
  writeFileSync(join(root, "node_modules/next/dist/bin/next"), [
    'const { existsSync, writeFileSync } = require("node:fs");',
    'const { join } = require("node:path");',
    'const data = process.env.DEZFIL_DATA_DIR;',
    'writeFileSync(join(data, "pid"), String(process.pid));',
    'writeFileSync(join(data, "browser.json"), JSON.stringify(process.env.DEZFIL_CHROMIUM_PATH ?? null));',
    'writeFileSync(join(data, "model.json"), JSON.stringify(process.env.OPENAI_BASE_URL ?? null));',
    'if (existsSync(join(data, "answer"))) require("node:http").createServer((_, res) => res.end("ok")).listen(Number(process.argv.at(-1)), "127.0.0.1");',
    "else setInterval(() => {}, 1000);",
  ].join("\n"));
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

  it.each([
    ["never becomes ready", false, /did not answer/],
    ["answers without the request observer", true, /request observer did not load/],
  ])("stops a server that %s before reporting the failure", async (_, answer, message) => {
    const folder = await makeScratch();
    if (answer) writeFileSync(join(folder.data, "answer"), "");
    let pid = 0;
    try {
      await expect(startServer({ root, port: await freePort(), scratch: folder, readyWithin: 1000 })).rejects.toThrow(message);
      pid = Number(readFileSync(join(folder.data, "pid"), "utf8"));
      expect(pid).toBeGreaterThan(0);
      expect(alive(pid)).toBe(false);
    } finally {
      if (pid && alive(pid)) process.kill(pid, "SIGKILL");
      rmSync(folder.folder, { recursive: true, force: true });
    }
  });

  // A map the run makes has no picture to inherit, so a server that found a
  // browser would start one to draw its card and talk to it over a socket
  // of its own: a request off the instance, which fails the run. On a
  // machine with a browser at the renderer's default place that would
  // happen every time; the server is started pointing at a file that does
  // not exist instead, so it makes no card picture on any machine.
  it("starts the server with no browser to draw map card pictures, on any machine", async () => {
    const folder = await makeScratch();
    let pid = 0;
    try {
      await expect(startServer({ root, port: await freePort(), scratch: folder, readyWithin: 1000 })).rejects.toThrow(/did not answer/);
      pid = Number(readFileSync(join(folder.data, "pid"), "utf8"));
      const browser = JSON.parse(readFileSync(join(folder.data, "browser.json"), "utf8"));
      expect(browser).toEqual(expect.any(String));
      expect(browser.startsWith(join(folder.folder, "/"))).toBe(true);
      vi.stubEnv("DEZFIL_CHROMIUM_PATH", browser);
      expect(pictureRendererAvailable()).toBe(false);
    } finally {
      vi.unstubAllEnvs();
      if (pid && alive(pid)) process.kill(pid, "SIGKILL");
      rmSync(folder.folder, { recursive: true, force: true });
    }
  });

  // The assistant scenes' model is served by the run, and the server is
  // told where it is; without the environment it is told nothing.
  it("starts the server with the environment the run serves it, and only that", async () => {
    for (const [environment, expected] of [[assistantEnvironment("http://127.0.0.1:41234"), "http://127.0.0.1:41234/v1"], [undefined, null]] as const) {
      const folder = await makeScratch();
      let pid = 0;
      try {
        await expect(startServer({ root, port: await freePort(), scratch: folder, environment, readyWithin: 1000 })).rejects.toThrow(/did not answer/);
        pid = Number(readFileSync(join(folder.data, "pid"), "utf8"));
        expect(JSON.parse(readFileSync(join(folder.data, "model.json"), "utf8"))).toBe(expected);
      } finally {
        if (pid && alive(pid)) process.kill(pid, "SIGKILL");
        rmSync(folder.folder, { recursive: true, force: true });
      }
    }
  });
});
