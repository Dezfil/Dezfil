import type { Database } from "better-sqlite3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as create } from "@/app/api/projects/route";
import * as metadata from "./metadata/db";
import { listProjects } from "./metadata/owned-projects";
import { PROJECT_NAME_MAX } from "./metadata/projects";
import { testAccountRequest, testAccountScope } from "./test-support/accounts";

/**
 * Two projects of one name read alike in every list and every question. The
 * window that makes one asks for a number where the name is taken; a program
 * that asks for nothing has its name kept as it sent it.
 */
let db: Database;
beforeEach(() => { db = metadata.open(":memory:"); vi.spyOn(metadata, "metadataDb").mockReturnValue(db); });
afterEach(() => { vi.restoreAllMocks(); db.close(); });

async function post(body: object, account?: string) {
  const request = new Request("http://instance.test/api/projects", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const answer = await create(testAccountRequest(request, db, account));
  return { status: answer.status, name: (await answer.json() as { name?: string }).name };
}

it("numbers a name one of the person's projects has, and says which it stored", async () => {
  const names = [];
  for (const name of ["Tram corridors", " tram corridors ", "Tram corridors", "Census 2020", "Census 2020"]) names.push((await post({ name, distinctName: true })).name);
  expect(names).toEqual(["Tram corridors", "tram corridors 2", "Tram corridors 3", "Census 2020", "Census 2020 (2)"]);
});

it("counts a project shared with the person, and says nothing of one they cannot open", async () => {
  await post({ name: "Shared" }, "owner");
  await post({ name: "Hidden" }, "owner");
  const [hidden, shared] = listProjects(testAccountScope(db, "owner"), db);
  expect([hidden.name, shared.name].sort()).toEqual(["Hidden", "Shared"]);
  testAccountScope(db, "guest");
  const id = [hidden, shared].find(({ name }) => name === "Shared")!.id;
  db.prepare("INSERT INTO project_people VALUES (?, 'guest', 'viewer', 'now')").run(id);
  expect((await post({ name: "Shared", distinctName: true }, "guest")).name).toBe("Shared 2");
  expect((await post({ name: "Hidden", distinctName: true }, "guest")).name).toBe("Hidden");
});

it("stays within the length a project's name may have", async () => {
  const long = "x".repeat(PROJECT_NAME_MAX);
  await post({ name: long });
  const second = (await post({ name: long, distinctName: true })).name!;
  expect(second).toBe(`${"x".repeat(PROJECT_NAME_MAX - 2)} 2`);
});

it("keeps a name sent without asking, and refuses a request that says neither yes nor no", async () => {
  expect([(await post({ name: "Trams" })).name, (await post({ name: "Trams" })).name, (await post({ name: "Trams", distinctName: false })).name]).toEqual(["Trams", "Trams", "Trams"]);
  expect((await post({ name: "Trams", distinctName: "yes" })).status).toBe(400);
  expect(listProjects(testAccountScope(db), db)).toHaveLength(3);
});
