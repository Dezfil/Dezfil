import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { instanceSettingsFixture } from "../../test-support/instance-settings";
import { testAccountScope } from "./test-support/accounts";
import { createMap } from "./map-service";
import { createProject } from "./metadata/owned-projects";
import { writeStoredSettings } from "./settings/store";
import { instanceCounts } from "./instance-limits";
import { admitInstanceCreation, checkInstanceCreationLimit } from "./instance-limit-admission";
import { dispatchAssistantTestRoute } from "./assistant/testing/route-dispatch";
import { testClient } from "./mcp/test-client";
import { recordCreationAttempt } from "../../test-support/instance-limit-assistant";
import { forgetSignInMode, outsideSignIn } from "../../test-support/outside-sign-in";

let f: ReturnType<typeof instanceSettingsFixture>, mapId: string;
beforeEach(() => {
  f = instanceSettingsFixture();
  const scope = testAccountScope(f.db, "admin");
  mapId = createMap(scope, "Original").id;
  createProject(scope, { name: "Original project" }, f.db);
  writeStoredSettings({ mapsLimit: 1, projectsLimit: 1, peopleLimit: 2 }, f.db);
});
afterEach(() => { f.close(); forgetSignInMode(); });

const roads = [
  { tool: "create_map", path: () => "/api/maps", args: () => ({ name: "Refused" }), key: "mapsLimit", count: 1 },
  { tool: "duplicate_map", path: () => `/api/maps/${mapId}/duplicate`, args: () => ({ id: mapId }), key: "mapsLimit", count: 1 },
  { tool: "create_project", path: () => "/api/projects", args: () => ({ name: "Refused" }), key: "projectsLimit", count: 1 },
  { tool: "invite_user", path: () => "/api/users", args: () => ({ name: "Refused", email: "invite@example.test" }), key: "peopleLimit", count: 2 },
];
const call = (road: typeof roads[number], token: boolean) => dispatchAssistantTestRoute(new Request(`http://instance.test${road.path()}`, {
  method: "POST", headers: { "content-type": "application/json", origin: "http://instance.test",
    ...(token ? { authorization: `Bearer ${f.token.secret}` } : { cookie: `dezfil_session=${f.admin.secret}` }) }, body: JSON.stringify(road.args()),
}));

describe("instance creation admission", () => {
  it.each([
    { kind: "maps", limit: 1, noun: "map" },
    { kind: "maps", limit: 2, noun: "maps" },
    { kind: "projects", limit: 1, noun: "project" },
    { kind: "projects", limit: 2, noun: "projects" },
    { kind: "people", limit: 1, noun: "person" },
    { kind: "people", limit: 2, noun: "people" },
  ] as const)("names a limit of $limit $noun in advisory and transactional refusals", ({ kind, limit, noun }) => {
    const key = `${kind}Limit`;
    writeStoredSettings({ [key]: 0 }, f.db);
    const scope = testAccountScope(f.db, "admin");
    if (limit === 2 && kind === "maps") createMap(scope, "Second");
    if (limit === 2 && kind === "projects") createProject(scope, { name: "Second" }, f.db);
    writeStoredSettings({ [key]: limit }, f.db);
    const before = instanceCounts(f.db);
    for (const check of [
      () => checkInstanceCreationLimit(kind, f.db),
      () => f.db.transaction(() => admitInstanceCreation(kind, f.db)).immediate(),
    ]) {
      expect(check).toThrow(expect.objectContaining({
        code: "instance_limit_reached", status: 409,
        message: expect.stringContaining(`This instance holds its limit of ${limit} ${noun}.`),
        extra: { key, limit, count: before[kind] },
      }));
    }
    expect(instanceCounts(f.db)).toEqual(before);
  });

  it.each(roads)("$tool refuses both session and token requests without creating anything", async road => {
    const before = instanceCounts(f.db);
    for (const token of [false, true]) {
      const response = await call(road, token);
      expect(response.status).toBe(409);
      const { error } = await response.json();
      expect(error).toMatchObject({ code: "instance_limit_reached", key: road.key, limit: road.count, count: road.count });
      expect(error.message).toContain("This instance holds its limit of");
      expect(error.message).toContain("An admin can change");
      expect(instanceCounts(f.db)).toEqual(before);
    }
  });

  it("tells who runs the server what makes room, which for a person is two steps", async () => {
    const said = async (road: typeof roads[number]) => (await (await call(road, false)).json()).error.message;
    expect(await said(roads[0])).toBe('This instance holds its limit of 1 map. Delete one, or raise the limit. An admin can change "Maps on this instance".');
    expect(await said(roads[3])).toBe('This instance holds its limit of 2 people. Deactivate an account that is no longer needed and delete it, or raise the limit. An admin can change "People on this instance".');
  });

  it("names the locked variable in the remedy", async () => {
    vi.stubEnv("DEZFIL_MAPS_LIMIT", "1");
    const response = await call(roads[0], false);
    expect(response.status).toBe(409);
    expect((await response.json()).error.message).toContain("Change DEZFIL_MAPS_LIMIT and restart");
  });

  const ADVICE: Record<string, string> = {
    mapsLimit: 'This instance holds its limit of 1 map. Delete one you no longer need. Whoever runs this server can change "Maps on this instance".',
    projectsLimit: 'This instance holds its limit of 1 project. Delete one you no longer need. Whoever runs this server can change "Projects on this instance".',
    peopleLimit: 'This instance holds its limit of 2 people. Deactivate an account that is no longer needed and delete it. Whoever runs this server can change "People on this instance".',
  };
  it("tells a person who signs in through an outside service what to delete, on the page, over the API and over MCP", async () => {
    vi.stubEnv("DEZFIL_MAPS_LIMIT", "1"); vi.stubEnv("DEZFIL_PROJECTS_LIMIT", "1"); vi.stubEnv("DEZFIL_PEOPLE_LIMIT", "2");
    outsideSignIn();
    const client = await testClient(request => {
      request.headers.set("authorization", `Bearer ${f.token.secret}`);
      return dispatchAssistantTestRoute(request);
    });
    try {
      for (const road of roads) {
        for (const token of [false, true]) expect((await (await call(road, token)).json()).error.message, road.tool).toBe(ADVICE[road.key]);
        const answer = await client.callTool({ name: road.tool, arguments: road.args() });
        expect(answer.structuredContent, road.tool).toMatchObject({ result: { error: { message: ADVICE[road.key] } } });
      }
    } finally { await client.close(); }
  });

  it("leaves a limit an admin may change to the admin, with an outside service too", async () => {
    outsideSignIn();
    expect((await (await call(roads[0], false)).json()).error.message)
      .toBe('This instance holds its limit of 1 map. Delete one you no longer need. An admin can change "Maps on this instance".');
  });

  it("returns the same refusal through the stock MCP client and real API dispatch", async () => {
    const client = await testClient(request => {
      request.headers.set("authorization", `Bearer ${f.token.secret}`);
      return dispatchAssistantTestRoute(request);
    });
    try {
      for (const road of roads) {
        const direct = await (await call(road, true)).json();
        const result = await client.callTool({ name: road.tool, arguments: road.args() });
        expect(result.isError, road.tool).toBe(true);
        expect(result.structuredContent, road.tool).toMatchObject({ result: direct });
      }
      expect(instanceCounts(f.db)).toEqual({ maps: 1, projects: 1, people: 2 });
    } finally { await client.close(); }
  });

  it.each(roads)("records a refused $tool assistant action through its real request", async road => {
    const result = await recordCreationAttempt(testAccountScope(f.db, "admin"), f.context, road.tool, road.args());
    expect(result.actions).toMatchObject([{ tool: road.tool, status: "refused" }]);
    expect(result.outcome).toMatchObject({ error: { code: "instance_limit_reached", key: road.key } });
    expect(instanceCounts(f.db)).toEqual({ maps: 1, projects: 1, people: 2 });
  });
});
