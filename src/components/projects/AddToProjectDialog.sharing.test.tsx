import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { SignedIn } from "../sharing/signed-in";
import { closePrivateState, openPrivateState } from "../auth/private-state";
import { AddToProjectDialog } from "./AddToProjectDialog";
import { AddItemsDialog } from "./AddItemsDialog";
import type { DependencyWire, FilingSubject } from "./add-model";

/**
 * Filing under sharing, as Bo, an Editor of Berlin and a Viewer of Port:
 * the dialog offers Bo's own datasets and the workflows of his own that
 * make them, each selectable on its own; another person's dependency is
 * listed as not his to add; the destinations are the projects he may file
 * into; nothing unselected is filed, and a refused compound filing changes
 * nothing and says so in the shipped note. The project-first picker offers
 * his own work and brings only what is his.
 */

vi.mock("../shell/use-project-name", () => ({ invalidateProjects: vi.fn(), useProjectFacts: () => (factsRead ? new Map(PROJECTS.map((project) => [project.id, project])) : null) }));

const ada = { name: "Ada Okafor", sqlName: "ada" };
const bo = { name: "Bo Lindqvist", sqlName: "bo" };
const cy = { name: "Cy Romero", sqlName: "cy" };
const dee = { name: "Dee Marsh", sqlName: "dee" };
const dep = (id: string, owner: typeof ada, producer: DependencyWire["producer"] = null): DependencyWire => ({
  id, name: id, qualifiedName: owner === bo ? id : `${owner.sqlName}.${id}`, owner, owned: owner === bo,
  source: "upload", rowCount: 3, projectIds: [], geometryColumn: "geom", geometryType: "POINT", producer,
});
const DEPS = [
  dep("stations", bo, { id: "w-bo", name: "Station catchments", owner: bo, owned: true }),
  dep("rents", ada, { id: "w-ada", name: "Rent pressure", owner: ada, owned: false }),
  dep("blocks", bo),
];
const PROJECTS = [
  { id: "mine", name: "Quay survey", mapCount: 1, tableCount: 2, role: "owner" },
  { id: "berlin", name: "Berlin housing study", mapCount: 3, tableCount: 5, role: "editor", owner: ada },
  { id: "port", name: "Port traffic", mapCount: 2, tableCount: 3, role: "viewer", owner: ada },
  { id: "rail", name: "Rail yards", mapCount: 1, tableCount: 1, role: "editor", owner: cy, ownerDeactivated: true },
];
/** Who is in Bo's own project, as its people route answers him. */
type Person = typeof ada & { role: string; deactivated: boolean };
const member = (who: typeof ada, role = "viewer", deactivated = false): Person => ({ ...who, role, deactivated });
let people: Person[] | "failed" | "pending";

/** The workflow-origin listing: Berlin holds one workflow, Quay survey none. */
const WORKFLOWS = [{ id: "w-bo", name: "Station catchments", projectId: "berlin" }];

/** Whether the page has read which projects Bo is in. */
let factsRead = true;
let calls: { url: string; method: string; body: unknown }[];
let refuse: string | null;
let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let done: unknown;
beforeEach(() => {
  calls = [];
  refuse = null;
  factsRead = true;
  done = null;
  people = [member(bo, "owner"), member(cy, "editor"), member(dee)];
  // No answer of the test before stands.
  closePrivateState();
  openPrivateState("bo");
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ url: input, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
    if (input === "/api/maps/m1/dependencies") return ok({ datasets: DEPS });
    if (input === "/api/maps/m2/dependencies") return ok({ datasets: [] });
    if (input === "/api/recipes/w1/dependencies") return ok({ datasets: [] });
    if (input === "/api/projects" && method === "GET") return ok(PROJECTS);
    if (input === "/api/projects/mine/people") {
      if (people === "pending") return new Promise(() => {});
      return people === "failed" ? { ok: false, status: 500, json: async () => ({}) } : ok({ people });
    }
    if (input === "/api/recipes?origin=workflow") return ok({ recipes: WORKFLOWS });
    if (input === "/api/projects" && method === "POST") return ok({ id: "made", name: "Quay survey 2" });
    if (input.endsWith("/members")) {
      return refuse
        ? { ok: false, status: 403, json: async () => ({ error: { code: "forbidden", message: refuse } }) }
        : ok({});
    }
    throw new Error(`unexpected ${method} ${input}`);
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

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const q = (selector: string) => host.document.querySelector(selector);
const all = (selector: string) => host.document.querySelectorAll(selector);
const click = async (el: HostElement | null | undefined) => {
  await act(async () => { el!.click(); });
  await settle();
};
/** The row (label) whose text holds a name. */
const row = (name: string) => all("label").find((l) => l.textContent.includes(name))!;
/** A producing workflow's own row, apart from the datasets it makes. */
const producerRow = (name: string) =>
  q("[data-producers]")!.querySelectorAll("label").find((l) => l.textContent.includes(name))!;
/** What a project's row says of its people. */
const who = (name: string) => row(name).querySelector("[data-project-people]")!.textContent;
/** React's own change handler on a checkbox or radio: the node host fires no change events. */
async function toggle(el: HostElement) {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"))!;
  const props = (el as unknown as Record<string, { onChange: (e: unknown) => void; checked: boolean }>)[key];
  await act(async () => props.onChange({ target: { checked: !props.checked } }));
  await settle();
}

/** The workflow that goes along with the map is in Berlin. */
const FLOW_LEAVES = " People who are only in Berlin housing study will no longer see the workflow that leaves it.";
const pick = (project: string) => toggle(row(project).querySelector('input[type="radio"]')!);
const seen = () => q("[data-access]")!.textContent;

async function openMap(projectId: string | null = null) {
  await act(async () => {
    root.render(
      <SignedIn account={bo}>
        <AddToProjectDialog subject={{ kind: "map", id: "m1", name: "Stations map", editRevision: "map-shown", projectId }}
          onClose={() => {}} onDone={(o) => { done = o; }} onTakeOut={() => {}} />
      </SignedIn>,
    );
  });
  await settle();
  await settle();
}

describe("the Add-to-project dialog as an Editor", () => {
  it("offers only the projects Bo may file into", async () => {
    await openMap();
    const destinations = all('input[name="add-destination"]').map((r) => r.parentElement!.textContent);
    expect(destinations.some((t) => t.includes("Quay survey"))).toBe(true);
    expect(destinations.some((t) => t.includes("Berlin housing study"))).toBe(true);
    expect(destinations.some((t) => t.includes("Port traffic"))).toBe(false);
  });

  it.each([["in none", []], ["a Viewer in one", ["port"]]] as const)("says there is none yet to somebody %s, and names what was searched only where something was", async (_who, left) => {
    const before = PROJECTS.splice(0);
    PROJECTS.push(...before.filter((project) => (left as readonly string[]).includes(project.id)));
    try {
      await openMap();
      const list = () => q('input[aria-label="Find a project"]')!.parentElement!.textContent;
      const search = (value: string) => act(async () => {
        const field = q('input[aria-label="Find a project"]')!, key = Object.keys(field).find((k) => k.startsWith("__reactProps$"))!;
        (field as unknown as Record<string, { onChange: (e: unknown) => void }>)[key].onChange({ target: { value } });
      });
      expect(list()).toContain("You have no project to add to yet.");
      expect(list()).not.toContain("No project named");
      await search("  ");
      expect(list()).toContain("You have no project to add to yet.");
      await search("Quay");
      expect(list()).toContain("No project named Quay.");
    } finally { PROJECTS.splice(0, PROJECTS.length, ...before); }
  });

  it("says who is in each project, and not what is in it", async () => {
    await openMap();
    expect(who("Quay survey")).toBe("Shared with Cy and Dee");
    expect(who("Berlin housing study")).toBe("Ada Okafor’s project");
    expect(who("New project")).toBe("Only you");
    expect(q("[data-project-people]")!.parentElement!.parentElement!.textContent).not.toMatch(/\d+ (map|dataset|workflow)/);
  });

  it("counts nobody who is deactivated, and says one's own unshared project is one's own", async () => {
    people = [member(bo, "owner"), member(cy, "editor", true)];
    await openMap();
    expect(who("Quay survey")).toBe("Only you");
  });

  it.each(["failed", "pending"] as const)("says nothing of the people of one's own project while their read is %s", async (state) => {
    people = state;
    await openMap();
    expect(who("Quay survey")).toBe("");
    // The move can be made meanwhile, so it is said without names.
    await pick("Quay survey");
    expect(seen()).toBe(`Everyone in Quay survey will see the map and the data and workflows you tick.${FLOW_LEAVES}`);
    expect(row("rents").textContent).toContain("In Quay survey, only people who can already open this dataset will see its layer.");
  });

  it("does not offer a project whose owner is deactivated, by press or by Enter", async () => {
    await openMap();
    expect(who("Rail yards")).toBe("read-only for now");
    expect(row("Rail yards").querySelector('input[type="radio"]')!.disabled).toBe(true);
    expect(row("Berlin housing study").querySelector('input[type="radio"]')!.disabled).toBe(false);
    const search = async (query: string) => {
      const field = all("input").find((input) => input.getAttribute("aria-label") === "Find a project")!, props = () => (field as unknown as Record<string, Record<string, (e: unknown) => void>>)[Object.keys(field).find((k) => k.startsWith("__reactProps$"))!];
      await act(async () => props().onChange({ target: { value: query } }));
      await act(async () => props().onKeyDown({ key: "Enter", preventDefault() {} }));
      await settle();
    };
    await search("Rail");
    expect([all('input[name="add-destination"]').some((r) => (r as unknown as { checked: boolean }).checked), seen()]).toEqual([false, ""]);
    await search("Berlin");
    expect(seen()).toContain("Everyone in Berlin housing study");
  });

  it("asks who is in Bo's own project alone, never in somebody else's", async () => {
    await openMap("berlin");
    await pick("Quay survey");
    expect(calls.map((c) => c.url).filter((url) => url.endsWith("/people"))).toEqual(["/api/projects/mine/people"]);
  });

  it("starts with Bo's own datasets and the workflow of his that makes them, each a box of its own", async () => {
    await openMap();
    const box = (name: string) => row(name).querySelector('input[type="checkbox"]')!;
    expect(box("stations").checked).toBe(true);
    expect(box("blocks").checked).toBe(true);
    expect(producerRow("Station catchments").querySelector('input[type="checkbox"]')!.checked).toBe(true);
  });

  it("says of Ada's dataset and of her workflow that they are hers and only she can add them, with no box to tick", async () => {
    await openMap();
    for (const r of [row("rents"), producerRow("Rent pressure")]) {
      const name = r.textContent;
      expect(r.hasAttribute("data-not-addable"), name).toBe(true);
      expect(r.textContent).toContain("Ada Okafor’s. Only they can add it to a project.");
      expect(r.querySelector('input[type="checkbox"]')?.disabled ?? true).toBe(true);
    }
  });

  it("names each dataset by its plain name, someone else's with its owner on the line under it", async () => {
    await openMap();
    const nameOf = (r: HostElement) => r.querySelectorAll("span").find((s) => /_dsName_/.test(s.className))!.textContent;
    expect(nameOf(row("stations"))).toBe("stations");
    expect(nameOf(row("rents"))).toBe("rents");
    expect(row("rents").textContent).not.toContain("ada.rents");
    expect(row("rents").querySelectorAll("b").map((b) => b.textContent)).toContain("Ada Okafor");
    expect(nameOf(producerRow("Rent pressure"))).toBe("Rent pressure");
  });

  it("files what is picked and nothing else: a dataset without its workflow", async () => {
    await openMap();
    await toggle(producerRow("Station catchments").querySelector('input[type="checkbox"]')!);
    await toggle(row("Berlin housing study").querySelector('input[type="radio"]')!);
    const confirm = all("button").find((b) => b.textContent.startsWith("Add 3 items to Berlin housing study"));
    expect(confirm, "the footer counts the map and two datasets").toBeTruthy();
    await click(confirm);
    expect(calls.find((c) => c.method === "PATCH")).toEqual({
      url: "/api/projects/berlin/members",
      method: "PATCH",
      body: { addMaps: ["m1"], addTables: ["stations", "blocks"], addRecipes: [], expectedRevisions: { "map:m1": "map-shown" } },
    });
    expect(done).toMatchObject({ projectId: "berlin", datasetIds: ["stations", "blocks"], workflowIds: [] });
  });

  it("asks for a number where a new project's name is taken, and goes on with the name it got", async () => {
    await openMap();
    await toggle(row("New project").querySelector('input[type="radio"]')!);
    const field = q('input[aria-label="New project name"]')!, key = Object.keys(field).find((k) => k.startsWith("__reactProps$"))!;
    await act(async () => (field as unknown as Record<string, { onChange: (e: unknown) => void }>)[key].onChange({ target: { value: "Quay survey" } }));
    await click(all("button").find((b) => b.textContent.startsWith("Add 4 items")));
    expect(calls.find((c) => c.method === "POST")).toMatchObject({ url: "/api/projects", body: { name: "Quay survey", distinctName: true } });
    expect(done).toMatchObject({ projectId: "made", projectName: "Quay survey 2" });
  });

  it("says a refused compound filing in the shipped note and keeps every choice", async () => {
    await openMap();
    refuse = "You can view this but cannot make this change.";
    await toggle(row("Berlin housing study").querySelector('input[type="radio"]')!);
    await click(all("button").find((b) => b.textContent.startsWith("Add 4 items")));
    expect(host.document.body.textContent).toContain("You can view this but cannot make this change.");
    expect(done).toBeNull();
    expect(row("stations").querySelector('input[type="checkbox"]')!.checked).toBe(true);
  });
});

describe("who will see it, said before it is put in", () => {
  it("is empty and announced until a project is picked", async () => {
    await openMap();
    expect(q("[data-access]")!.getAttribute("role")).toBe("status");
    expect(seen()).toBe("");
  });

  it("names the people of one's own project, with what is ticked to go along", async () => {
    await openMap();
    await pick("Quay survey");
    expect(seen()).toBe(`Cy Romero and Dee Marsh will see the map and the data and workflows you tick.${FLOW_LEAVES}`);
    expect(q("[data-access]")!.querySelectorAll("b").map((b) => b.textContent)).toEqual(["Cy Romero and Dee Marsh", "Berlin housing study"]);
    await toggle(producerRow("Station catchments").querySelector('input[type="checkbox"]')!);
    expect(seen()).toBe("Cy Romero and Dee Marsh will see the map and the data you tick.");
  });

  it("says of somebody else's project that everyone in it will, and names nobody", async () => {
    await openMap();
    await pick("Berlin housing study");
    expect(seen()).toBe("Everyone in Berlin housing study will see the map and the data and workflows you tick.");
  });

  it("says who will no longer see a map that leaves one's own project", async () => {
    people = [member(bo, "owner"), member(ada), member(cy, "editor", true), member(dee)];
    await openMap("mine");
    expect(who("Quay survey")).toBe("current project");
    await pick("Berlin housing study");
    expect(seen()).toBe(
      "Everyone in Berlin housing study will see the map and the data and workflows you tick. " +
        "People who are only in Quay survey will no longer see the map.",
    );
    await toggle(row("New project").querySelector('input[type="radio"]')!);
    expect(seen()).toBe(`Ada Okafor and Dee Marsh will no longer see the map.${FLOW_LEAVES}`);
  });

  it("says who loses it where the two projects have one name and one owner", async () => {
    PROJECTS.push({ id: "other-berlin", name: "Berlin housing study", mapCount: 0, tableCount: 0, role: "editor", owner: ada });
    try {
      await openMap("berlin");
      const [current, other] = all("label").filter((l) => l.textContent.includes("Berlin housing study"));
      expect(current.textContent).toContain("current project");
      await toggle(other.querySelector('input[type="radio"]')!);
      expect(seen()).toBe("Everyone in Berlin housing study (2 of 2) will see the map and the data and workflows you tick. " +
        "People who are only in Berlin housing study (1 of 2) will no longer see the map and the workflow that leaves it.");
    } finally { PROJECTS.pop(); }
  });

  it("says what the people will miss of a dataset that stays behind", async () => {
    await openMap();
    const missing = (name: string) => row(name).querySelector("[data-missing-layer]")?.textContent ?? null;
    expect(missing("rents")).toBeNull();
    await pick("Quay survey");
    const line = "In Quay survey, only people who can already open this dataset will see its layer.";
    expect(["stations", "rents", "blocks"].map(missing)).toEqual([null, line, null]);
    await toggle(row("blocks").querySelector('input[type="checkbox"]')!);
    expect(["stations", "rents", "blocks"].map(missing)).toEqual([null, line, line]);
    await toggle(row("New project").querySelector('input[type="radio"]')!);
    expect(["stations", "rents", "blocks"].map(missing)).toEqual([null, null, null]);
  });

  it("says who loses a ticked workflow that leaves one's own project, in the line under the projects", async () => {
    WORKFLOWS[0].projectId = "mine";
    try {
      await openMap();
      await pick("Berlin housing study");
      expect(seen()).toBe("Everyone in Berlin housing study will see the map and the data and workflows you tick. " +
        "People who are only in Quay survey will no longer see the workflow that leaves it.");
      await toggle(row("New project").querySelector('input[type="radio"]')!);
      expect(seen()).toBe("Cy Romero and Dee Marsh will no longer see the workflow that leaves Quay survey.");
    } finally { WORKFLOWS[0].projectId = "berlin"; }
  });

  it("says a ticked workflow leaves the project it is in", async () => {
    await openMap();
    const leaves = () => producerRow("Station catchments").querySelector("[data-moves-out]")?.textContent ?? null;
    expect(leaves()).toBeNull();
    await pick("Quay survey");
    expect(leaves()).toBe("moves out of Berlin housing study");
    await toggle(producerRow("Station catchments").querySelector('input[type="checkbox"]')!);
    expect(leaves()).toBeNull();
    await toggle(producerRow("Station catchments").querySelector('input[type="checkbox"]')!);
    await pick("Berlin housing study");
    expect(leaves()).toBeNull();
  });
});

describe("the last button", () => {
  const last = () => all("button").at(-1)!.textContent;
  it("moves what is filed, and says where to", async () => {
    await openMap("berlin");
    expect(last()).toBe("Move");
    await pick("Quay survey");
    expect(last()).toBe("Move to Quay survey");
    expect(host.document.body.textContent).toContain("Map · 2 datasets · 1 workflow");
    await toggle(row("New project").querySelector('input[type="radio"]')!);
    expect(last()).toBe("Move to a new project");
  });

  it("adds what is not filed, by count", async () => {
    await openMap();
    await pick("Quay survey");
    expect(last()).toBe("Add 4 items to Quay survey");
  });

  it("waits for a new project's name that is not too long, and says the limit", async () => {
    await openMap();
    await toggle(row("New project").querySelector('input[type="radio"]')!);
    const field = () => all("input").find((each) => each.getAttribute("aria-label") === "New project name")!;
    const name = async (value: string) => {
      const key = Object.keys(field()).find((k) => k.startsWith("__reactProps$"))!;
      await act(async () => (field() as unknown as Record<string, { onChange: (e: unknown) => void }>)[key].onChange({ target: { value } }));
      const message = host.document.querySelector(`[id="${field().getAttribute("aria-describedby")}"]`)?.textContent ?? null;
      const last = all("button").at(-1)! as unknown as { disabled: boolean };
      return [(field() as unknown as { value: string }).value.length, message, last.disabled];
    };
    expect(await name("x".repeat(180))).toEqual([180, "At most 120 characters.", true]);
    expect(await name("x".repeat(120))).toEqual([120, null, false]);
  });
});

describe("the project-first picker as an Editor", () => {
  const openPicker = async (projectId: string, over: object = {}) => {
    await act(async () => {
      root.render(
        <SignedIn account={bo}>
          <AddItemsDialog projectId={projectId} projectName="Quay survey"
            catalogue={{ status: "ready", value: { maps: [], workflows: [], tables: [], ...over } }}
            names={new Map()} members={{ workflows: new Set(), tables: new Set() }}
            onRetryCatalogue={() => {}} onClose={() => {}} onDone={() => {}} />
        </SignedIn>,
      );
    });
    await settle();
  };
  const empty = () => q("[data-picker-empty]")!.textContent;

  it("says why somebody else's map is not listed, where somebody else is in the project", async () => {
    await openPicker("mine", { maps: [{ id: "m2", name: "Rent map", projectId: "port", layerCount: 1, owner: ada }] });
    expect(empty()).toBe("You have no maps outside this project. Other people add their own.");
    expect(host.document.body.textContent).toContain("Only your own work is listed.");
    expect(all("button").at(-1)!.textContent).toBe("Add");
  });

  it("leaves other people out where one is alone", async () => {
    people = [member(bo, "owner"), member(cy, "editor", true)];
    await openPicker("mine");
    expect(empty()).toBe("You have no maps outside this project.");
  });

  it("asks nothing about the people of somebody else's project", async () => {
    await openPicker("berlin");
    expect(empty()).toBe("You have no maps outside this project. Other people add their own.");
    expect(calls).toEqual([]);
  });

  it("offers Bo's own work alone and names what a picked map leaves out", async () => {
    await act(async () => {
      root.render(
        <SignedIn account={bo}>
          <AddItemsDialog projectId="berlin" projectName="Berlin housing study"
            catalogue={{ status: "ready", value: {
              maps: [{ id: "m1", name: "Stations map", editRevision: "map-shown", projectId: null, layerCount: 2, owner: bo },
                { id: "m2", name: "Rent map", projectId: "port", layerCount: 1, owner: ada }] as never,
              workflows: [], tables: [],
            } }}
            names={new Map()} members={{ workflows: new Set(), tables: new Set() }}
            onRetryCatalogue={() => {}} onClose={() => {}} onDone={() => {}} />
        </SignedIn>,
      );
    });
    await settle();
    expect(all("[data-picker-row]").map((r) => r.textContent).join()).not.toContain("Rent map");
    await toggle(all('input[type="checkbox"]')[0]);
    await settle();
    const sub = q("[data-picker-sub]")!.textContent;
    expect(sub).toContain("brings stations, blocks");
    expect(sub).toMatch(/ · Ada Okafor’s rents stays out\. Only they can add it\.$/);
  });
});

describe("what moves along, and who loses it, in the project-first picker", () => {
  const maps = [
    { id: "m1", name: "Stations map", projectId: null, layerCount: 2, owner: bo },
    { id: "m2", name: "Ferry map", projectId: "gone", layerCount: 1, owner: bo },
  ];
  async function open(workflows: object[], projectId = "berlin") {
    await act(async () => {
      root.render(
        <SignedIn account={bo}>
          <AddItemsDialog projectId={projectId} projectName="Here"
            catalogue={{ status: "ready", value: { maps, workflows, tables: [] } as never }}
            names={new Map(PROJECTS.map((project) => [project.id, project.name]))} members={{ workflows: new Set(), tables: new Set() }}
            onRetryCatalogue={() => {}} onClose={() => {}} onDone={() => {}} />
        </SignedIn>,
      );
    });
    await settle();
    await toggle(row("Stations map").querySelector('input[type="checkbox"]')!);
    await settle();
  }
  const flow = (projectId: string | null) => [{ id: "w-bo", name: "Station catchments", origin: "workflow", projectId, owner: bo, summary: { nodes: 2 } }];
  const sub = () => q("[data-picker-sub]")!.textContent;

  it("names the workflow that moves with a map, the project it leaves and the people who lose it there", async () => {
    await open(flow("mine"));
    expect(sub()).toBe("brings stations, blocks · moves the workflow Station catchments out of Quay survey · Ada Okafor’s rents stays out. Only they can add it.");
    // Who is in Berlin is not Bo's to know, so some of these may be there too.
    expect(seen()).toBe("People who are only in Quay survey will no longer see what moves out of it.");
  });

  it("calls no project of Bo's one Bo is not in while the projects are being read", async () => {
    factsRead = false;
    await open(flow("mine"));
    expect(seen()).toBe("People who are only in Quay survey will no longer see what moves out of it.");
    expect(sub()).toContain("moves the workflow Station catchments out of Quay survey");
  });

  it("tells the project it leaves apart from another of its name", async () => {
    PROJECTS.push({ id: "second", name: "Quay survey", mapCount: 0, tableCount: 0, role: "editor", owner: ada });
    try {
      await open(flow("mine"));
      expect(sub()).toContain("moves the workflow Station catchments out of Quay survey (Shared with Cy and Dee)");
      expect(seen()).toBe("People who are only in Quay survey (Shared with Cy and Dee) will no longer see what moves out of it.");
    } finally { PROJECTS.pop(); }
  });

  it("says the same of somebody else's project it leaves", async () => {
    await open(flow("port"), "mine");
    expect(seen()).toBe("People who are only in Port traffic will no longer see what moves out of it.");
  });

  it("shows what comes along as such in its own list, and lets it go with the pick that brings it", async () => {
    await open(flow("mine"));
    await act(async () => { all('[role="tab"]').find((tab) => tab.textContent.startsWith("Workflows"))!.click(); });
    const box = () => row("Station catchments").querySelector('input[type="checkbox"]') as unknown as { checked: boolean; disabled: boolean };
    expect(row("Station catchments").querySelector("[data-picker-sub]")!.textContent).toBe("comes along with Stations map · moves out of Quay survey");
    expect([box().checked, box().disabled]).toEqual([true, true]);
    await act(async () => { all('[role="tab"]').find((tab) => tab.textContent.startsWith("Maps"))!.click(); });
    await toggle(row("Stations map").querySelector('input[type="checkbox"]')!);
    await act(async () => { all('[role="tab"]').find((tab) => tab.textContent.startsWith("Workflows"))!.click(); });
    expect([box().checked, box().disabled]).toEqual([false, false]);
    expect(row("Station catchments").querySelector("[data-picker-sub]")).toBeNull();
  });

  it("names a workflow that is in no project without a loss, which nobody has", async () => {
    await open(flow(null));
    expect(sub()).toContain("brings stations, blocks and the workflow Station catchments");
    expect(seen()).toBe("");
  });

  it("says it of a picked map that leaves a project the reader is not in", async () => {
    await open(flow("mine"));
    await toggle(row("Ferry map").querySelector('input[type="checkbox"]')!);
    await settle();
    expect(row("Ferry map").textContent).toContain("moves out of a project you’re not in");
    expect(seen()).toBe("People who are only in Quay survey or a project you’re not in will no longer see what moves out of them.");
  });
});

describe("the projects one's own work is in", () => {
  let asked: unknown;
  async function open(subject: FilingSubject) {
    asked = null;
    // Each opening is a fresh dialog, as the lists mount it.
    act(() => root.render(null));
    await act(async () => {
      root.render(
        <SignedIn account={bo}>
          <AddToProjectDialog subject={subject} onClose={() => {}} onDone={(o) => { done = o; }}
            onTakeOut={(o) => { asked = o; }} />
        </SignedIn>,
      );
    });
    await settle();
    await settle();
  }
  const says = (row: string) => q(`[${row}]`)?.querySelector("span")!.textContent ?? null;
  const takeOut = (row: string) => q(`[${row}]`)!.querySelector("button");
  const NOT_IN = "data-unreached-project", IN = "data-in-project";

  it("offers to take it out of one that one is not in, and asks before it does", async () => {
    await open({ kind: "dataset", id: "customers", name: "customers", projectIds: ["gone"] });
    expect([says(NOT_IN), says(IN)]).toEqual(["In a project you’re not in. Its people still see this dataset.", null]);
    await click(takeOut(NOT_IN));
    expect(asked).toEqual([{ id: "gone", name: null }]);
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
    expect(done).toBeNull();
  });

  it.each([
    [{ kind: "map", id: "m1", name: "Stations map", editRevision: "map-shown", projectId: "gone" }, "In a project you’re not in. Its people still see this map. Moving it also takes it out of there."],
    [{ kind: "workflow", id: "w1", name: "Station catchments", editRevision: "workflow-shown", projectId: "gone" }, "In a project you’re not in. Its people still see this workflow. Moving it also takes it out of there."],
  ] as const)("says it of a $kind too", async (subject, words) => {
    await open(subject);
    expect([says(NOT_IN), says(IN)]).toEqual([words, null]);
    await click(takeOut(NOT_IN));
    expect(asked).toEqual([{ id: "gone", name: null }]);
  });

  it("names those that one is in, a Viewer's project included, apart from the others", async () => {
    await open({ kind: "dataset", id: "stations", name: "stations", projectIds: ["port", "gone", "mine", "other"] });
    expect([says(NOT_IN), says(IN)]).toEqual(["In 2 projects you’re not in. Their people still see this dataset.", "In Port traffic and Quay survey."]);
    await click(takeOut(IN));
    expect(asked).toEqual([{ id: "port", name: "Port traffic" }, { id: "mine", name: "Quay survey" }]);
    await click(takeOut(NOT_IN));
    expect(asked).toEqual([{ id: "gone", name: null }, { id: "other", name: null }]);
  });

  it("tells two of one name apart, where it is and where it can go", async () => {
    PROJECTS.push({ id: "second", name: "Quay survey", mapCount: 0, tableCount: 0, role: "editor", owner: ada });
    try {
      const rows = () => all("label").filter((l) => l.textContent.includes("Quay survey")).map((l) => l.textContent);
      await open({ kind: "dataset", id: "stations", name: "stations", projectIds: ["mine", "second"] });
      expect(says(IN)).toBe("In Quay survey (Shared with Cy and Dee) and Quay survey (Ada Okafor’s project).");
      expect(rows()).toEqual(["Quay survey (Shared with Cy and Dee)current project", "Quay survey (Ada Okafor’s project)current project"]);
      await open({ kind: "dataset", id: "stations", name: "stations", projectIds: [] });
      // Who is in each stands at the end of its row already.
      expect(rows()).toEqual(["Quay surveyShared with Cy and Dee", "Quay surveyAda Okafor’s project"]);
    } finally { PROJECTS.pop(); }
  });

  it("says nothing for work that is in no project", async () => {
    await open({ kind: "dataset", id: "stations", name: "stations", projectIds: [] });
    expect([says(NOT_IN), says(IN)]).toEqual([null, null]);
  });
});
