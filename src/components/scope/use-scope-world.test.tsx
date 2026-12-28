import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readJson } from "../read-failure";
import { mountForm } from "../testing/field-host";
import type { ProjectScope } from "./model";
import { useScopeWorld } from "./use-scope-world";

/**
 * The three reads behind a list that has a project filter: the projects'
 * names, the whole list and the picked project's. Every answer is held by
 * the test, so each can come late, out of turn or not at all.
 */

type Item = { id: string };
type World = ReturnType<typeof useScopeWorld<Item>>;
let world: World;
function Page({ scope }: { scope: ProjectScope }) {
  const read = useScopeWorld<Item>({
    kind: "things",
    scope,
    fetchUnscoped: () => readJson("load the things", "/api/things"),
    fetchScoped: (param) => readJson("load the things", `/api/things?project=${param}`),
  });
  // Handed out for the test to read and press.
  Object.assign(out, { world: read });
  return null;
}
const out: { world?: World } = {};

let form: ReturnType<typeof mountForm>;
let asked: { url: string; answer: (response: Response) => void; drop: () => void }[];
beforeEach(() => {
  asked = [];
  vi.stubGlobal("fetch", vi.fn((url: string) => new Promise<Response>((answer, reject) => {
    asked.push({ url, answer, drop: () => reject(new TypeError("Failed to fetch")) });
  })));
  form = mountForm();
});
afterEach(() => {
  form.unmount();
  vi.unstubAllGlobals();
});
const show = async (scope: ProjectScope) => { await form.render(<Page scope={scope} />); world = out.world!; };
/** Answer the oldest open question to this address. */
const answer = async (url: string, body: unknown, status = 200) => {
  const at = asked.findIndex((a) => a.url === url);
  if (at < 0) throw new Error(`nobody asked ${url}`);
  const [one] = asked.splice(at, 1);
  await act(async () => { one.answer(Response.json(body, { status })); });
  await form.settle();
  world = out.world!;
};
const refusal = (message: string) => ({ error: { code: "not_found", message } });

describe("a failure", () => {
  it("names the read it was: the picked project's list", async () => {
    await show({ kind: "project", id: "gone" });
    await answer("/api/things?project=gone", refusal("No project with id gone."), 404);
    expect(world.state).toMatchObject({ status: "failed", error: "No project with id gone.", failure: { status: 404, request: "picked" } });
  });

  it("names the read it was: the projects' names, refused in the same way", async () => {
    await show({ kind: "project", id: "p" });
    await answer("/api/projects", refusal("No project with id gone."), 404);
    expect(world.state).toMatchObject({ status: "failed", error: "No project with id gone.", failure: { status: 404, request: "projects" } });
  });

  it("names the read it was: the whole list", async () => {
    await show({ kind: "all" });
    await answer("/api/things", { error: { code: "internal", message: "No." } }, 500);
    expect(world.state).toMatchObject({ status: "failed", failure: { status: 500, request: "all" } });
  });
});

describe("what the filter knows while a list loads or has failed", () => {
  const A = { kind: "project", id: "a" } as const;
  const B = { kind: "project", id: "b" } as const;
  const names = [
    { id: "a", name: "Atlas", updatedAt: "2026-02-01T00:00:00Z" },
    { id: "b", name: "Berlin", updatedAt: "2026-01-01T00:00:00Z" },
  ];
  const known = () => [world.known.projects?.map((p) => p.name) ?? null, world.known.all?.map((t) => t.id) ?? null];

  it("is nothing at first, then each answer as it lands", async () => {
    await show(A);
    expect(known()).toEqual([null, null]);
    await answer("/api/projects", names);
    expect(known()).toEqual([["Atlas", "Berlin"], null]);
    await answer("/api/things", [{ id: "one" }, { id: "two" }]);
    expect(known()).toEqual([["Atlas", "Berlin"], ["one", "two"]]);
    expect(world.state.status).toBe("pending");
  });

  it("stays when the picked project's list fails", async () => {
    await show(A);
    await answer("/api/projects", names);
    await answer("/api/things?project=a", { error: { code: "internal", message: "No." } }, 500);
    await answer("/api/things", [{ id: "one" }]);
    expect(world.state.status).toBe("failed");
    expect(known()).toEqual([["Atlas", "Berlin"], ["one"]]);
  });

  it("stays from one project to the next and back, whatever order the answers come in", async () => {
    await show(A);
    await answer("/api/projects", names);
    await answer("/api/things", [{ id: "one" }]);
    await answer("/api/things?project=a", [{ id: "one" }]);
    await show(B);
    expect([world.state.status, ...known()]).toEqual(["pending", ["Atlas", "Berlin"], ["one"]]);
    // Back before B has answered: A's list stands and asks again, and its
    // answers land first.
    const late = asked.splice(0);
    await show(A);
    expect([world.state.status, ...known()]).toEqual(["ready", ["Atlas", "Berlin"], ["one"]]);
    await answer("/api/projects", names);
    await answer("/api/things", [{ id: "one" }, { id: "new" }]);
    await answer("/api/things?project=a", [{ id: "one" }]);
    expect(world.state).toMatchObject({ status: "ready", value: { scoped: [{ id: "one" }] } });
    // B's answers, older, come last and change nothing.
    asked = late;
    await answer("/api/things", []);
    await answer("/api/projects", []);
    await answer("/api/things?project=b", []);
    expect(known()).toEqual([["Atlas", "Berlin"], ["one", "new"]]);
    expect(world.state).toMatchObject({ status: "ready", value: { scoped: [{ id: "one" }] } });
    await show(B);
    expect([world.state.status, ...known()]).toEqual(["pending", ["Atlas", "Berlin"], ["one", "new"]]);
  });

  it("follows a change made on the page into the next load", async () => {
    await show(A);
    await answer("/api/projects", names);
    await answer("/api/things", [{ id: "one" }, { id: "two" }]);
    await answer("/api/things?project=a", [{ id: "one" }]);
    await act(async () => { world.mutate((w) => ({ ...w, all: w.all.filter((t) => t.id !== "one"), scoped: [] })); });
    world = out.world!;
    expect(known()).toEqual([["Atlas", "Berlin"], ["two"]]);
    await show(B);
    expect(known()).toEqual([["Atlas", "Berlin"], ["two"]]);
  });

  it("does not let an answer from before a change bring back what the change took", async () => {
    await show(A);
    await answer("/api/projects", names);
    await answer("/api/things", [{ id: "one" }, { id: "two" }]);
    await answer("/api/things?project=a", [{ id: "one" }]);
    const remove = world.mutate;
    await show(B);
    await act(async () => { remove((w) => ({ ...w, all: w.all.filter((t) => t.id !== "one"), scoped: [] })); });
    await answer("/api/things", [{ id: "one" }, { id: "two" }]);
    expect(known()).toEqual([["Atlas", "Berlin"], ["two"]]);
  });
});

describe("a project whose id is \"all\"", () => {
  it("is not everything: Show all from there reads the whole list anew", async () => {
    await show({ kind: "project", id: "all" });
    await answer("/api/projects", []);
    await answer("/api/things", [{ id: "one" }]);
    await answer("/api/things?project=all", refusal("No project with id all."), 404);
    expect(world.state.status).toBe("failed");
    await show({ kind: "all" });
    expect(world.state.status).toBe("pending");
    await answer("/api/projects", []);
    await answer("/api/things", [{ id: "one" }]);
    expect(world.state).toMatchObject({ status: "ready", value: { scoped: [{ id: "one" }] } });
  });
});
