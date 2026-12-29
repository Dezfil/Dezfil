import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closePrivateState, openPrivateState } from "../auth/private-state";
import { installDomHost } from "../testing/dom-host";
import type { ProjectPersonWire } from "./people";
import { invalidateProjectPeople, useProjectPeople, useProjectPeopleNow, type PeopleRead } from "./use-project-people";

/**
 * Who is in a project, for a page that says who is about to see something:
 * asked again each time it opens and whenever they change, and not known until
 * the answer lands. A failed read is told apart from an empty one.
 */

const person = (sqlName: string): ProjectPersonWire => ({ name: sqlName, sqlName, role: "viewer", deactivated: false });

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let asked: string[];
let answer: (id: string) => Promise<ProjectPersonWire[] | null>;
let now: ReadonlyMap<string, PeopleRead>;
const keep = (read: ReadonlyMap<string, PeopleRead>) => { now = read; };

function Now({ ids }: { ids: string[] }) {
  const read = useProjectPeopleNow(ids);
  useEffect(() => keep(read), [read]);
  return null;
}
function Kept({ ids }: { ids: string[] }) {
  useProjectPeople(ids);
  return null;
}

beforeEach(() => {
  asked = [];
  answer = async () => [person("ada")];
  closePrivateState();
  openPrivateState("bo");
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const id = /^\/api\/projects\/(.+)\/people$/.exec(url)![1];
    asked.push(id);
    const people = await answer(id);
    return { ok: people !== null, status: people ? 200 : 500, json: async () => ({ people }) };
  }));
  host = installDomHost();
  const container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  vi.unstubAllGlobals();
});
const render = (node: React.ReactNode) => act(async () => {
  root.render(node);
  await new Promise((r) => setTimeout(r, 0));
});

describe("the people of a project, asked now", () => {
  it("are loading until they answer, and only the projects named are asked for", async () => {
    let land!: (people: ProjectPersonWire[]) => void;
    answer = () => new Promise((resolve) => { land = resolve; });
    await render(<Now ids={["p1", "p1"]} />);
    expect(now).toEqual(new Map([["p1", { status: "loading" }]]));
    expect(asked).toEqual(["p1"]);
    await act(async () => { land([person("ada")]); await new Promise((r) => setTimeout(r, 0)); });
    expect(now.get("p1")).toEqual({ status: "ready", people: [person("ada")] });
  });

  it("say a failed read, apart from a project with nobody in it", async () => {
    answer = async (id) => (id === "p1" ? null : []);
    await render(<Now ids={["p1", "p2"]} />);
    expect([now.get("p1"), now.get("p2")]).toEqual([{ status: "failed" }, { status: "ready", people: [] }]);
  });

  it("are asked for again when the page holds an answer, and are not known until the new one lands", async () => {
    await render(<Kept ids={["p1"]} />);
    expect(asked).toEqual(["p1"]);
    let land!: (people: ProjectPersonWire[]) => void;
    answer = () => new Promise((resolve) => { land = resolve; });
    await render(<Now ids={["p1"]} />);
    expect(asked).toEqual(["p1", "p1"]);
    expect(now.get("p1")).toEqual({ status: "loading" });
    await act(async () => { land([person("cy")]); await new Promise((r) => setTimeout(r, 0)); });
    expect(now.get("p1")).toEqual({ status: "ready", people: [person("cy")] });
    // Somebody was taken out meanwhile: nobody is named until that is read.
    await act(async () => { invalidateProjectPeople(); await new Promise((r) => setTimeout(r, 0)); });
    expect([asked.length, now.get("p1")]).toEqual([3, { status: "loading" }]);
    await act(async () => { land([]); await new Promise((r) => setTimeout(r, 0)); });
    expect(now.get("p1")).toEqual({ status: "ready", people: [] });
  });

  it("are not known from the last time when the same project is asked for once more", async () => {
    await render(<Now ids={["p1"]} />);
    expect(now.get("p1")).toEqual({ status: "ready", people: [person("ada")] });
    await render(<Now ids={[]} />);
    let land!: (people: ProjectPersonWire[]) => void;
    answer = () => new Promise((resolve) => { land = resolve; });
    await render(<Now ids={["p1"]} />);
    expect([asked.length, now.get("p1")]).toEqual([2, { status: "loading" }]);
    await act(async () => { land([]); await new Promise((r) => setTimeout(r, 0)); });
    expect(now.get("p1")).toEqual({ status: "ready", people: [] });
  });

  it("ask nothing when no project is one's own", async () => {
    await render(<Now ids={[]} />);
    expect(asked).toEqual([]);
    expect(now.size).toBe(0);
  });
});
