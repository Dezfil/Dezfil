import { afterEach, describe, expect, it, vi } from "vitest";
import { findLosses, leaveProject, leftNote, lossWords, notLeftWords, ownPages, sharesOnlyHere, type Departure } from "./leaving";

afterEach(() => { vi.unstubAllGlobals(); });

const refusal = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status });
const missing = () => refusal(404, "not_found", "The requested resource was not found.");

describe("leaving, told as what is stored", () => {
  /** A server that keeps whether the reader is in the project. */
  function server({ press, project }: { press: (leave: () => void) => Response; project?: (inIt: boolean) => Response }) {
    let inIt = true;
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      asked.push(`${init?.method ?? "GET"} ${url}`);
      if (init?.method === "POST") return press(() => { inIt = false; });
      return project ? project(inIt) : inIt ? Response.json({ id: "P" }) : missing();
    }));
    return asked;
  }
  const gone = (): never => { throw new TypeError("Failed to fetch"); };
  const broken = () => refusal(500, "internal", "Something went wrong.");
  const PRESS = "POST /api/projects/P/leave";
  const LOOK = "GET /api/projects/P";

  it.each<[string, Parameters<typeof server>[0], Departure, string[]]>([
    ["it worked", { press: (leave) => { leave(); return Response.json({ left: true }); } }, { is: "left" }, [PRESS]],
    ["the server refused it", { press: () => refusal(409, "project_owner_cannot_leave", "The project's owner cannot leave.") },
      { is: "still", why: "The project's owner cannot leave." }, [PRESS]],
    ["the reader was out of it already", { press: missing }, { is: "left" }, [PRESS]],
    ["the server stored it, then broke", { press: (leave) => { leave(); return broken(); } }, { is: "left" }, [PRESS, LOOK]],
    ["the server broke before it", { press: broken }, { is: "still", why: null }, [PRESS, LOOK]],
    ["the server broke before it and says why", { press: () => refusal(507, "storage_full", "The disk is full.") },
      { is: "still", why: "The disk is full." }, [PRESS, LOOK]],
    ["the answer got lost after it", { press: (leave) => { leave(); return gone(); } }, { is: "left" }, [PRESS, LOOK]],
    ["the press never arrived", { press: gone }, { is: "still", why: null }, [PRESS, LOOK]],
    ["the answer broke off", { press: (leave) => { leave(); return new Response("{\"le", { status: 200 }); } }, { is: "left" }, [PRESS, LOOK]],
    ["the server is gone for good", { press: gone, project: gone }, { is: "unknown" }, [PRESS, LOOK]],
    ["a proxy's 404 says nothing", { press: () => new Response("Not here", { status: 404 }), project: () => new Response("Not here", { status: 404 }) },
      { is: "unknown" }, [PRESS, LOOK]],
  ])("%s", async (_, answers, departure, requests) => {
    const asked = server(answers);
    expect(await leaveProject("P")).toEqual(departure);
    expect(asked).toEqual(requests);
  });

  it("says that one is still in the project only when that is known", () => {
    expect(notLeftWords("Berlin cycling safety", { is: "still", why: null }))
      .toBe("You’re still in Berlin cycling safety. Leaving it didn’t work, so try again.");
    expect(notLeftWords("Berlin cycling safety", { is: "still", why: "The project's owner cannot leave." }))
      .toBe("You’re still in Berlin cycling safety. The project's owner cannot leave.");
    expect(notLeftWords("Berlin cycling safety", { is: "unknown" }))
      .toBe("Couldn’t confirm that you left. Check your connection, then try again.");
  });
});

describe("what stays, and where it is found", () => {
  const mine = { owner: { sqlName: "me" } };
  const map = { projectId: "P", ...mine };
  const dataset = { projectIds: ["P", "Q"], ...mine };
  const none = { maps: [], workflows: [], tables: [] };

  it.each<[string, Parameters<typeof ownPages>[0], string, string | undefined]>([
    ["no own work", none, "You left Survey.", undefined],
    ["maps", { ...none, maps: [map] }, "You left Survey. Your own work stays in it, and you still find it in Maps.", "Open Maps"],
    ["workflows and data", { ...none, workflows: [map], tables: [dataset] },
      "You left Survey. Your own work stays in it, and you still find it in Workflows and Data.", "Open Workflows"],
    ["all three", { maps: [map], workflows: [map], tables: [dataset] },
      "You left Survey. Your own work stays in it, and you still find it in Maps, Workflows and Data.", "Open Maps"],
    ["other people's work, and work in another project",
      { maps: [{ ...map, projectId: "Q" }, { ...map, owner: { sqlName: "lena" } }], workflows: [], tables: [{ projectIds: ["P"], owner: { sqlName: "lena" } }] },
      "You left Survey.", undefined],
  ])("%s", (_, world, text, label) => {
    const note = leftNote("Survey", ownPages(world, "P", "me"));
    expect(note.text).toBe(text);
    expect(note.open?.label).toBe(label);
  });

  it("leads to the first page it names, and to none while nobody is known", () => {
    expect(leftNote("Survey", ownPages({ ...none, tables: [dataset] }, "P", "me")).open).toEqual({ label: "Open Data", href: "/data" });
    expect(ownPages({ maps: [map], workflows: [map], tables: [dataset] }, "P", null)).toEqual([]);
  });
});

describe("what leaving costs", () => {
  const lena = { name: "Lena Vogel", sqlName: "lena" };
  const me = { name: "Me", sqlName: "me" };

  it.each([
    ["data of somebody else, here alone", [{ owner: lena, projectIds: ["P"] }], "me", true],
    ["also in another project of the reader's", [{ owner: lena, projectIds: ["P", "Q"] }], "me", false],
    ["only in another project", [{ owner: lena, projectIds: ["Q"] }], "me", false],
    ["the reader's own", [{ owner: me, projectIds: ["P"] }], "me", false],
    ["an unknown reader", [{ owner: lena, projectIds: ["P"] }], null, false],
    ["no data", [], "me", false],
  ])("is looked up only for data that nothing else shares: %s", (_, tables, reader, looks) => {
    expect(sharesOnlyHere(tables, "P", reader)).toBe(looks);
  });

  const map = (id: string, projectId: string | null, more: object = {}) => ({ id, name: `Map ${id}`, projectId, owner: me, layerCount: 1, ...more });
  const workflow = (id: string, projectId: string | null, more: object = {}) => ({ id, name: `Workflow ${id}`, projectId, owner: me, steps: [{}], ...more });
  const uses = (projectIds: string[], more: object = {}) => ({ owned: false, projectIds, producer: null, ...more });

  function serve({ maps = [] as object[] | null, workflows = [] as object[], data = {} as Record<string, object[] | null> }) {
    const asked: string[] = [];
    let open = 0;
    const most = { atOnce: 0 };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      asked.push(url);
      if (url === "/api/maps") return maps ? Response.json(maps) : refusal(500, "internal", "Something went wrong.");
      if (url.startsWith("/api/recipes?")) return Response.json({ recipes: workflows });
      most.atOnce = Math.max(most.atOnce, ++open);
      await new Promise((r) => setTimeout(r, 0));
      open -= 1;
      const datasets = data[url.split("/")[3]];
      return datasets ? Response.json({ datasets }) : refusal(422, "dependencies_unresolved", "The layer could not be analyzed.");
    }));
    return { asked, most };
  }
  const losses = async (signal = new AbortController().signal) => {
    const told: string[][] = [];
    await findLosses("P", "me", signal, (names) => told.push(names));
    return told;
  };

  it("finds it for a map in the project, one outside it and one in another project, and not where another project shares the same data", async () => {
    serve({
      maps: [map("outside", null), map("elsewhere", "Q"), map("here", "P"), map("both", null), map("own", "P")],
      data: { outside: [uses(["P"])], elsewhere: [uses(["Q"]), uses(["P"])], here: [uses(["P"])], both: [uses(["P", "Q"])], own: [uses(["P"], { owned: true })] },
    });
    expect((await losses()).at(-1)).toEqual(["Map here", "Map outside", "Map elsewhere"]);
  });

  it("finds it for a workflow, but not for its own result that somebody else calculated", async () => {
    serve({
      maps: [map("m", null)],
      workflows: [workflow("reads", "P"), workflow("ran", "P")],
      data: { m: [uses(["P"], { producer: { id: "ran" } })], reads: [uses(["P"])], ran: [uses(["P"], { producer: { id: "ran" } })] },
    });
    expect((await losses()).at(-1)).toEqual(["Workflow reads", "Map m"]);
  });

  it("asks only for the reader's own items that hold something", async () => {
    const { asked } = serve({
      maps: [map("lenas", "P", { owner: lena }), map("empty", "P", { layerCount: 0 }), map("m", "P")],
      workflows: [workflow("lenasToo", "P", { owner: lena }), workflow("bare", "P", { steps: [] })],
      data: { m: [] },
    });
    expect(await losses()).toEqual([]);
    expect(asked).toEqual(["/api/maps", "/api/recipes?origin=workflow", "/api/maps/m/dependencies"]);
  });

  it("names what it could find out, and asks a few at a time", async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `m${i}`);
    const { most } = serve({
      maps: ids.map((id) => map(id, null)),
      data: Object.fromEntries(ids.map((id, i) => [id, i % 2 ? [uses(["P"])] : null])),
    });
    expect((await losses()).at(-1)).toEqual(["Map m1", "Map m3", "Map m5", "Map m7", "Map m9", "Map m11"]);
    expect(most.atOnce).toBe(4);
    serve({ maps: null, workflows: [workflow("w", null)], data: { w: [uses(["P"])] } });
    expect((await losses()).at(-1)).toEqual(["Workflow w"]);
  });

  it("ends with the dialog", async () => {
    const closed = new AbortController();
    const { asked } = serve({ maps: [map("m", "P")], data: { m: [uses(["P"])] } });
    const told = losses(closed.signal);
    closed.abort();
    expect(await told).toEqual([]);
    expect(asked).not.toContain("/api/maps/m/dependencies");
  });

  it.each([
    [["Bike lane gaps"], "[Bike lane gaps] uses"],
    [["Bike lane gaps", "Accidents"], "[Bike lane gaps and Accidents] use"],
    [["A", "B", "C"], "[A, B and C] use"],
    [["A", "B", "C", "D"], "4 of your maps and workflows use"],
  ])("names one, two or three, and counts from four on", (names, start) => {
    const { who, named, rest } = lossWords(names);
    expect(`${named ? `[${who}]` : who} ${rest}`).toBe(`${start} data that only this project shares with you, so you will lose it there.`);
  });
});
