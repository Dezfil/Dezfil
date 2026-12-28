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
