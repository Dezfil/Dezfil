import { act, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MapsScreen } from "./MapsScreen";
import { closePrivateState, openPrivateState } from "./auth/private-state";
import { SignedIn } from "./sharing/signed-in";
import { mountForm } from "./testing/field-host";
import type { HostElement } from "./testing/dom-host";
import { BUILT_IN_PICTURE_BASEMAPS } from "@/lib/test-support/basemaps";

/**
 * Deleting from the Maps page, over a server that can change between the
 * read of the list and the press: two quick clicks delete a draft nobody else
 * sees, and nothing that somebody else sees or that is published, whichever
 * of the two the page knew.
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/maps" }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light" }) }));
vi.mock("./use-view-prefs", async (original) => ({
  ...(await original<typeof import("./use-view-prefs")>()),
  useViewPrefs: () => ({ view: "grid", sort: "name", settled: true, setView: vi.fn(), setSort: vi.fn() }),
}));
vi.mock("./scope/use-scope", () => ({ useProjectScope: () => ({ scope: { kind: "all" }, setScope: vi.fn() }) }));
vi.mock("./MapStrip", () => ({ MapStrip: () => null }));

const lena = { name: "Lena Vogt", sqlName: "lena" };
const ilse = { name: "Ilse Brandt", sqlName: "ilse" };
const person = (name: string, role = "viewer") => ({ id: name, name, sqlName: name.split(" ")[0].toLowerCase(), role, deactivated: false });
const stamp = { createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-02T00:00:00Z" };
type Held = { projectId: string | null; published: boolean; editRevision: string };
const map = (id: string, name: string, over: Partial<Held> = {}) => ({
  id, name, widgets: [], publishToken: null, publishedAt: null, layerCount: 1, layerColors: [], owner: lena, home: "lena", ...stamp,
  projectId: null, published: false, editRevision: "r1", ...over,
});
const project = (id: string, name: string, owner = lena) => ({ id, name, note: null, role: owner === lena ? "owner" : "editor", owner, ...stamp });

let form: ReturnType<typeof mountForm>;
/** The server's own state, which a test changes behind the page's back. */
let store: { maps: ReturnType<typeof map>[]; projects: ReturnType<typeof project>[]; people: Record<string, ReturnType<typeof person>[]> };
/** Addresses that fail, are held until let go, or refuse. */
let broken: Set<string>;
let held: Map<string, (() => void)[]>;
let sent: { revision: string | null }[];
let refusal: (() => Response) | null;

const answer = (url: string, init?: RequestInit): Response => {
  if (broken.has(url)) return Response.json({ error: { code: "internal", message: "Not now." } }, { status: 500 });
  const id = /^\/api\/maps\/([\w-]+)$/.exec(url)?.[1];
  if (init?.method === "DELETE") {
    const revision = new Headers(init.headers).get("X-Edit-Revision");
    sent.push({ revision });
    if (refusal) return refusal();
    if (store.maps.find((m) => m.id === id)?.editRevision !== revision) {
      return Response.json({ error: { code: "stale_revision", message: "This item has changed. Reload it before trying again." } }, { status: 409 });
    }
    store.maps = store.maps.filter((m) => m.id !== id);
    return new Response(null, { status: 204 });
  }
  if (id) return Response.json(store.maps.find((m) => m.id === id));
  if (url === "/api/maps") return Response.json(store.maps);
  if (url === "/api/projects") return Response.json(store.projects);
  const people = store.people[/^\/api\/projects\/([\w-]+)\/people$/.exec(url)?.[1] ?? ""];
  if (people) return Response.json({ people });
  return Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });
};

beforeEach(() => {
  store = {
    maps: [map("m1", "Bike lane gaps"), map("m2", "Modal filters")],
    projects: [project("own", "Berlin cycling safety"), project("theirs", "Kiezblocks", ilse)],
    people: { own: [person("Lena Vogt", "owner")] },
  };
  broken = new Set();
  held = new Map();
  sent = [];
  refusal = null;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const wait = init?.method === "DELETE" ? undefined : held.get(url);
    // A held answer is made when it is asked for: it can be out of date when it lands.
    const now = answer(url, init);
    if (wait) await new Promise<void>((go) => wait.push(go));
    return now;
  }));
  form = mountForm();
  // No test starts with the people another one read, and each keeps its own.
  closePrivateState();
  openPrivateState("lena");
});
afterEach(() => {
  form.unmount();
  vi.unstubAllGlobals();
});

const change = (id: string, over: Partial<Held>) => { store.maps = store.maps.map((m) => (m.id === id ? { ...m, ...over } : m)); };
const letGo = async (url: string) => {
  const waiting = held.get(url) ?? [];
  held.delete(url);
  await act(async () => { for (const go of waiting) go(); });
  await form.settle();
};
async function open() {
  await form.render(<SignedIn account={lena}><MapsScreen pictureBasemaps={BUILT_IN_PICTURE_BASEMAPS} /></SignedIn>);
  await form.settle();
}
const bin = (name = "Bike lane gaps") => form.all("[data-card-delete]").find((b) => b.getAttribute("aria-label")?.endsWith(name))!;
const question = () => form.document.querySelector("[data-delete-map]");
/** What the question says under its title: who loses the map, and the rest. */
const said = () => question()!.querySelector("small")!.querySelectorAll("span").map((s) => s.textContent);
const press = (el: HostElement) => form.press(el);
const pressDelete = async () => { await press(form.button("Delete map")); await form.settle(); };
const listed = () => form.all('[role="link"]').map((l) => l.getAttribute("aria-label"));
const STAY = "This can’t be undone. The datasets stay.";
const LINK = "Its link and every embed stop working.";

/** Where a map can stand that is not its owner's alone, and what is said. */
const ROWS: [string, Partial<Held>, () => void, string][] = [
  ["in one's own project with Jonas", { projectId: "own" }, () => { store.people.own.push(person("Jonas Weber")); }, "Jonas loses it too."],
  ["in one's own project with Jonas and Mara", { projectId: "own" }, () => { store.people.own.push(person("Jonas Weber"), person("Mara Lindt")); }, "Jonas and Mara lose it too."],
  ["in one's own project whose people cannot be read", { projectId: "own" }, () => { broken.add("/api/projects/own/people"); }, "Everyone in Berlin cycling safety loses it too."],
  ["in somebody else's project", { projectId: "theirs" }, () => {}, "Everyone in Kiezblocks loses it too."],
  ["in a project one is not in", { projectId: "gone" }, () => {}, "The people of a project you’re not in lose it too."],
  ["published", { published: true }, () => {}, LINK],
  ["published in somebody else's project", { projectId: "theirs", published: true }, () => {}, `Everyone in Kiezblocks loses it too. ${LINK}`],
];

describe("two quick clicks", () => {
  it("delete a draft in no project, and one in a project nobody else is in", async () => {
    change("m2", { projectId: "own" });
    await open();
    for (const name of ["Bike lane gaps", "Modal filters"]) {
      await press(bin(name));
      expect(bin(name).textContent).toBe("Delete?");
      await press(bin(name));
      await form.settle();
      expect(question()).toBeNull();
      expect(listed()).not.toContain(`Open ${name}`);
    }
    expect(store.maps).toEqual([]);
  });

  it.each(ROWS)("ask about a map %s that the list knew of", async (_where, over, prepare, line) => {
    change("m1", over);
    prepare();
    await open();
    await press(bin());
    expect(question()!.getAttribute("aria-label")).toBe("Delete Bike lane gaps");
    expect(said()).toEqual([line, STAY]);
    // The second click finds the page behind the question; whatever it hits, nothing goes.
    await act(async () => bin().click());
    await form.settle();
    expect([sent, store.maps.length]).toEqual([[], 2]);
  });

  it.each(ROWS)("ask about a map that came to be %s after the list was read", async (_where, over, prepare, line) => {
    // The list holds a draft in a project nobody else is in.
    change("m1", { projectId: "own" });
    await open();
    change("m1", { projectId: "own", editRevision: "r2", ...over });
    prepare();
    held.set("/api/maps/m1", []);
    await press(bin());
    expect(bin().textContent, "what the page knew arms the bin").toBe("Delete?");
    await press(bin());
    await letGo("/api/maps/m1");
    expect([sent, listed().length]).toEqual([[], 2]);
    expect(said()).toEqual([line, STAY]);
  });

  it("ask by themselves after the first, once the read says so", async () => {
    change("m1", { projectId: "own" });
    await open();
    store.people.own.push(person("Jonas Weber"));
    await press(bin());
    await form.settle();
    expect(said()).toEqual(["Jonas loses it too.", STAY]);
    expect(bin().textContent, "the bin is put away").not.toContain("Delete?");
  });

  it("ask while the people are still loading, and name them once they are read", async () => {
    change("m1", { projectId: "own" });
    store.people.own.push(person("Jonas Weber"));
    held.set("/api/projects/own/people", []);
    await open();
    await press(bin());
    expect(said()).toEqual(["Everyone in Berlin cycling safety loses it too.", STAY]);
    await letGo("/api/projects/own/people");
    expect(said()).toEqual(["Jonas loses it too.", STAY]);
  });

  it("wait for the read of the first, and do not delete on one that fails", async () => {
    await open();
    held.set("/api/maps/m1", []);
    broken.add("/api/maps/m1");
    await press(bin());
    await press(bin());
    await form.settle();
    expect([sent, question()]).toEqual([[], null]);
    expect(bin().disabled, "the press is taken").toBe(true);
    await letGo("/api/maps/m1");
    expect([sent, said()]).toEqual([[], ["", STAY]]);
  });

  it("ask the server for the people anew, whatever another map's bin is still waiting for", async () => {
    change("m1", { projectId: "own" });
    change("m2", { projectId: "own" });
    await open();
    held.set("/api/projects/own/people", []);
    await press(bin("Modal filters"));
    await form.settle();
    // That answer, still on its way, was made before Jonas was added.
    const before = held.get("/api/projects/own/people")!;
    held.delete("/api/projects/own/people");
    store.people.own.push(person("Jonas Weber"));
    await press(bin());
    await press(bin());
    await form.settle();
    expect([sent, said()[0]]).toEqual([[], "Jonas loses it too."]);
    await act(async () => { for (const go of before) go(); });
    await form.settle();
    expect([sent, said()[0], store.maps.length]).toEqual([[], "Jonas loses it too.", 2]);
  });

  it("never turn the open question into one about another map: that one comes after it", async () => {
    change("m2", { published: true });
    await open();
    held.set("/api/maps/m1", []);
    change("m1", { published: true, editRevision: "r2" });
    await press(bin());
    await press(bin());
    await press(bin("Modal filters"));
    await letGo("/api/maps/m1");
    expect([question()!.getAttribute("aria-label"), form.all("[data-delete-map]").length]).toEqual(["Delete Modal filters", 1]);
    await press(form.button("Cancel"));
    expect([question()!.getAttribute("aria-label"), sent]).toEqual(["Delete Bike lane gaps", []]);
    await press(form.button("Cancel"));
    expect([question(), sent, listed().length]).toEqual([null, [], 2]);
  });

  it("delete once a slow read says that nobody else sees it", async () => {
    await open();
    held.set("/api/maps/m1", []);
    await press(bin());
    await press(bin());
    await form.settle();
    expect(sent).toEqual([]);
    await letGo("/api/maps/m1");
    expect([sent.length, question(), listed()]).toEqual([1, null, ["Open Modal filters"]]);
  });

  it("find a project that is newer than the list", async () => {
    await open();
    store.projects.push(project("new", "Night routes"));
    store.people.new = [person("Lena Vogt", "owner"), person("Mara Lindt")];
    change("m1", { projectId: "new", editRevision: "r2" });
    await press(bin());
    await form.settle();
    expect(said()[0]).toBe("Mara loses it too.");
  });

  it("send the draft as the list held it, so one that was edited since is refused as before", async () => {
    await open();
    change("m1", { editRevision: "r2" });
    await press(bin());
    await form.settle();
    await press(bin());
    await form.settle();
    expect(sent).toEqual([{ revision: "r1" }]);
    expect(form.main.textContent).toContain("This item has changed. Reload it before trying again.");
    expect([listed().length, question()]).toEqual([2, null]);
  });
});

describe("the question", () => {
  const ask = async () => {
    change("m1", { published: true });
    await open();
    await press(bin());
    await form.settle();
  };

  it("is described by what it costs, and Cancel leaves the map and goes back to the bin", async () => {
    await ask();
    expect(form.one(`[id="${question()!.getAttribute("aria-describedby")}"]`).textContent).toBe(`${LINK}${STAY}`);
    await press(form.button("Cancel"));
    expect([question(), sent, form.document.activeElement === bin()]).toEqual([null, [], true]);
    // A bin that was asked about arms nothing.
    expect(bin().textContent).not.toContain("Delete?");
  });

  it("deletes, and the focus lands on the next map's bin", async () => {
    await ask();
    await pressDelete();
    expect([question(), listed()]).toEqual([null, ["Open Modal filters"]]);
    expect(form.document.activeElement === bin("Modal filters")).toBe(true);
  });

  it("puts the focus on the title when the last map goes", async () => {
    store.maps = [map("m1", "Bike lane gaps", { published: true })];
    await open();
    await press(bin());
    await pressDelete();
    expect(form.focused()).toBe("h1");
  });

  it("stays after a refusal and says why, and the next press deletes the map as it is now", async () => {
    await ask();
    refusal = () => { refusal = null; change("m1", { editRevision: "r2", projectId: "theirs" }); return Response.json({ error: { code: "stale_revision", message: "This item has changed. Reload it before trying again." } }, { status: 409 }); };
    await pressDelete();
    expect(question()!.textContent).toContain("This item has changed. Reload it before trying again.");
    expect(said()[0]).toBe(`Everyone in Kiezblocks loses it too. ${LINK}`);
    expect(form.button("Delete map").disabled).toBe(false);
    await pressDelete();
    expect(sent.map((s) => s.revision)).toEqual(["r1", "r2"]);
    expect(question()).toBeNull();
  });

  it("says that the server cannot be reached", async () => {
    await ask();
    refusal = () => { throw new TypeError("Failed to fetch"); };
    await pressDelete();
    expect(question()!.textContent).toContain("Couldn't delete the map. Is the server reachable?");
  });

  it("deletes nothing it did not say: a press before the read has landed waits, and is asked again", async () => {
    change("m1", { projectId: "theirs" });
    await open();
    change("m1", { projectId: "theirs", published: true, editRevision: "r2" });
    held.set("/api/maps/m1", []);
    await press(bin());
    await pressDelete();
    expect([sent, form.button("Delete map").disabled]).toEqual([[], true]);
    await letGo("/api/maps/m1");
    expect([sent, said()[0]]).toEqual([[], `Everyone in Kiezblocks loses it too. ${LINK}`]);
    await pressDelete();
    expect(sent).toEqual([{ revision: "r2" }]);
  });

  it("is asked of nobody about somebody else's map, which has no bin", async () => {
    store.maps = [{ ...map("m1", "Bike lane gaps", { projectId: "own" }), owner: ilse }];
    await open();
    expect(form.all("[data-card-delete]")).toHaveLength(0);
  });
});
