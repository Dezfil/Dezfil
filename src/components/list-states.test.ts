import { describe, expect, it } from "vitest";
import { listShown, openingShown, scopeAt, tablesShown, type ListAt, type ListPage } from "./list-states";
import type { FailureFacts } from "./read-failure";
import type { ProjectScope } from "./scope/model";
import type { NothingShown } from "./ui/ListArea";

/**
 * Which state a list page is in, and its words. Every sentence is written
 * out here, page by page, and never put together from the code's own parts.
 */

const ready = { status: "ready", value: null } as const;
const pending = { status: "pending" } as const;
const failed = (facts: Partial<FailureFacts> = {}) =>
  ({ status: "failed", error: "The note's sentence.", failure: { status: 500, code: "internal", words: "The store is closed.", ...facts } }) as const;
const at = (over: Partial<ListAt>): ListAt => ({ read: ready, held: 4, left: 4, query: "", ...over });
const says = (page: ListPage, over: Partial<ListAt>) => listShown(page, at(over)) as NothingShown;
/** Heading, sentence and button, as they are read. */
const read = (page: ListPage, over: Partial<ListAt>) => {
  const { heading, typed, sentence, button } = says(page, over);
  return [typed === undefined ? heading : `${heading} “${typed}”`, sentence, button?.says ?? null];
};

describe("the order of the states", () => {
  // Each pair at once: what comes first in the order is what shows.
  it.each([
    ["loading before failed: Try again is on its way", { read: pending }, "loading"],
    ["loading before empty: an empty answer is never shown before it came", { read: pending, held: 0, left: 0 }, "loading"],
    ["loading before no match", { read: pending, left: 0, query: "hexbin" }, "loading"],
    ["failed before empty", { read: failed(), held: 0, left: 0 }, "failed"],
    ["failed before no match", { read: failed(), left: 0, query: "hexbin" }, "failed"],
    ["empty before no match, whatever is typed", { held: 0, left: 0, query: "hexbin", chip: true }, "empty"],
    ["no match before the list", { left: 0, query: "hexbin" }, "none"],
    ["the list, all of it", {}, "list"],
    ["the list, narrowed", { left: 1, query: "hexbin" }, "list"],
  ] as [string, Partial<ListAt>, string][])("%s", (_what, over, is) => {
    expect(listShown("maps", at(over)).is).toBe(is);
  });

  it("never calls Users or Templates empty", () => {
    for (const page of ["users", "templates"] as const) expect(listShown(page, at({ held: 0, left: 0, query: "hexbin" }))).toEqual({ is: "list" });
  });
});

describe("loading and failed, page by page", () => {
  it.each([
    ["maps", "Reading your maps…", "Your maps didn't load"],
    ["data", "Reading your tables…", "Your data didn't load"],
    ["workflows", "Reading your workflows…", "Your workflows didn't load"],
    ["projects", "Reading your projects…", "Your projects didn't load"],
    ["connections", "Reading your connections…", "Your connections didn't load"],
    ["users", "Reading the users…", "The users didn't load"],
    ["templates", "Reading the templates…", "The templates didn't load"],
  ] as const)("%s", (page, loading, didNot) => {
    expect(says(page, { read: pending })).toEqual({ is: "loading", sentence: loading });
    expect(read(page, { read: failed() })).toEqual([didNot, "Something went wrong on the server. Try again in a moment.", "Try again"]);
  });
});

describe("what happened", () => {
  it.each([
    ["no answer at all", { status: null, code: null, words: null }, "The server can’t be reached. Check your connection, then try again.", null],
    ["busy, with words", { status: 503, code: "ingress_unavailable", words: "Not yet." }, "The server is busy. Try again in a moment.", "Not yet."],
    ["busy, without a word", { status: 503, code: null, words: null }, "The server is busy. Try again in a moment.", "Request failed (503)"],
    ["too long", { status: 504, code: null, words: null }, "The server did not answer in time. Try again in a moment.", "Request failed (504)"],
    ["anything else, with words", {}, "Something went wrong on the server. Try again in a moment.", "The store is closed."],
    ["anything else, without a word", { code: null, words: null }, "Something went wrong on the server. Try again in a moment.", "Request failed (500)"],
  ] as [string, Partial<FailureFacts>, string, string | null][])("%s", (_what, facts, sentence, detail) => {
    expect(says("maps", { read: failed(facts) })).toMatchObject({ sentence, detail });
  });

  it("goes by what happened: a sentence that sounds like silence, from a server that answered", () => {
    const words = "Couldn't load the maps. Is the server reachable?";
    expect(says("maps", { read: { status: "failed", error: words, failure: { status: 500, code: "internal", words } } }))
      .toMatchObject({ sentence: "Something went wrong on the server. Try again in a moment.", detail: words });
  });

  it("shows the note's sentence for what was no read", () => {
    expect(says("users", { read: { status: "failed", error: "The mode could not be read." } })).toMatchObject({ detail: "The mode could not be read." });
  });
});

describe("empty", () => {
  it.each([
    ["maps", "No maps yet", "A map shows your data on a basemap. Style it, then share a link.", "New map"],
    ["data", "No data yet", "Upload a file or import from a source. Your maps and workflows use what you add here.", "Add data"],
    ["workflows", "No workflows yet", "A workflow turns your data into new datasets, step by step.", "New workflow"],
    ["projects", "No projects yet", "A project keeps maps, data and workflows together. You can share it with other people.", "New project"],
    ["connections", "No connections yet", "Connect a PostGIS database, then import its tables into Data.", "Add connection"],
  ] as const)("%s", (page, ...words) => {
    expect(read(page, { held: 0, left: 0 })).toEqual(words);
    expect(says(page, { held: 0, left: 0 }).button?.does).toBe("add");
  });

  it("has no button where a rule keeps the person from adding", () => {
    expect(read("connections", { held: 0, left: 0, heldBack: true })).toEqual(["No connections yet", "Connect a PostGIS database, then import its tables into Data.", null]);
  });
});

describe("empty because of the project filter", () => {
  const lab: ProjectScope = { kind: "project", id: "p" };
  const scope = (picked: ProjectScope, over: Partial<NonNullable<ListAt["scope"]>> = {}) =>
    ({ held: 0, left: 0, scope: { picked, name: "Berlin Mobility Lab", viewOnly: false, frozen: false, frozenBy: null, elsewhere: true, ...over } });
  const VIEW = "You are a Viewer here. Editors can add to it.";

  it.each([
    ["maps", "No maps in Berlin Mobility Lab yet", "A new map you make here goes into this project.", "New map"],
    ["data", "No data in Berlin Mobility Lab yet", "New data you add here goes into this project.", "Add data"],
    ["workflows", "No workflows in Berlin Mobility Lab yet", "A new workflow you make here goes into this project.", "New workflow"],
  ] as const)("%s in a project one can add to, and in one to view", (page, heading, goes, add) => {
    expect(read(page, scope(lab))).toEqual([heading, goes, add]);
    expect(read(page, scope(lab, { viewOnly: true }))).toEqual([heading, VIEW, null]);
  });

  it("offers nothing to add where the project's owner is deactivated, and says so to an Editor and a Viewer alike", () => {
    const frozen = (page: "maps" | "data" | "workflows", role: "editor" | "viewer") => {
      const project = { id: "p", name: "Kiezblocks", role, owner: { name: "Ilse Brandt", sqlName: "ilse" }, ownerDeactivated: true };
      return read(page, { held: 0, left: 0, scope: scopeAt(lab, { projects: [project], all: [] }) });
    };
    const NOBODY = "Ilse’s account is deactivated, so nobody can add to this project.";
    for (const role of ["editor", "viewer"] as const) {
      expect(frozen("maps", role)).toEqual(["No maps in Kiezblocks yet", NOBODY, null]);
      expect(frozen("data", role)).toEqual(["No data in Kiezblocks yet", NOBODY, null]);
      expect(frozen("workflows", role)).toEqual(["No workflows in Kiezblocks yet", NOBODY, null]);
    }
    // Without the owner's name there is no such sentence, and an Editor is not promised either.
    const unnamed = { id: "p", name: "Kiezblocks", role: "viewer" as const, ownerDeactivated: true };
    expect(read("maps", { held: 0, left: 0, scope: scopeAt(lab, { projects: [unnamed], all: [] }) }))
      .toEqual(["No maps in Kiezblocks yet", "You are a Viewer here.", null]);
  });

  it.each([
    ["maps", "No maps outside a project", "Every map you can open is in a project.", "New map", "No maps yet"],
    ["data", "No data outside a project", "All the data you can open is in a project.", "Add data", "No data yet"],
    ["workflows", "No workflows outside a project", "Every workflow you can open is in a project.", "New workflow", "No workflows yet"],
  ] as const)("%s in no project, while others exist and with none at all", (page, heading, every, add, none) => {
    expect(read(page, scope({ kind: "none" }))).toEqual([heading, every, add]);
    expect(read(page, scope({ kind: "none" }, { elsewhere: false }))[0]).toBe(none);
    expect(read(page, scope({ kind: "all" }, { elsewhere: false }))[0]).toBe(none);
  });

  it.each([
    ["maps", "No maps in a project you’re not in", "Every map you can open is in a project you’re in, or in none.", "Show all maps", "No maps yet"],
    ["data", "No data in a project you’re not in", "All the data you can open is in projects you’re in, or in none.", "Show all data", "No data yet"],
    ["workflows", "No workflows in a project you’re not in", "Every workflow you can open is in a project you’re in, or in none.", "Show all workflows", "No workflows yet"],
  ] as const)("%s in a project one is not in, once the last has left it", (page, heading, reached, all, none) => {
    expect(read(page, scope({ kind: "unreached" }))).toEqual([heading, reached, all]);
    expect(says(page, scope({ kind: "unreached" })).button?.does).toBe("all");
    expect(read(page, scope({ kind: "unreached" }, { elsewhere: false }))[0]).toBe(none);
  });

  it.each([["maps", "Show all maps"], ["data", "Show all data"], ["workflows", "Show all workflows"]] as const)("%s in a project that is gone", (page, all) => {
    const gone = { read: failed({ status: 404, code: "not_found", words: "No project with id p.", request: "picked" }) };
    expect(read(page, { ...scope(lab), ...gone })).toEqual(["This project can't be opened", "It was deleted, or it is no longer shared with you.", all]);
    expect(says(page, { ...scope(lab), ...gone })).toMatchObject({ is: "empty", button: { does: "all" } });
    // An address without a project in it can never be opened either.
    expect(read(page, { ...scope({ kind: "invalid" }), read: failed({ status: 400, request: "picked" }) })[2]).toBe(all);
  });

  it("does not take another read's refusal for a project that is gone", () => {
    for (const request of ["projects", "all"]) {
      expect(says("maps", { ...scope(lab), read: failed({ status: 404, code: "not_found", request }) }).is).toBe("failed");
    }
    expect(says("maps", { ...scope(lab), read: failed({ status: 500, request: "picked" }) }).is).toBe("failed");
  });

  it("does not take a 404 that is not the app's own for one either: it can be tried again", () => {
    for (const code of [null, "route_missing"]) {
      const shown = says("maps", { ...scope(lab), read: failed({ status: 404, code, words: null, request: "picked" }) });
      expect([shown.is, shown.button?.does, shown.detail]).toEqual(["failed", "again", "Request failed (404)"]);
    }
  });
});

describe("no match", () => {
  it.each([
    ["maps", "No maps match “hexbin”", "maps", "map", "No maps match this filter"],
    ["data", "No data matches “hexbin”", "datasets", "dataset", "No data matches this filter"],
    ["workflows", "No workflows match “hexbin”", "workflows", "workflow", "No workflows match this filter"],
    ["projects", "No projects match “hexbin”", "projects", "project", "No projects match this filter"],
    ["connections", "No connections match “hexbin”", "connections", "connection", "No connections match this filter"],
    ["users", "No users match “hexbin”", "users", "user", "No users match this filter"],
    ["templates", "No templates match “hexbin”", "templates", "template", "No templates match this filter"],
  ] as const)("%s", (page, heading, many, one, filter) => {
    const typed = { left: 0, query: " hexbin " };
    expect(read(page, typed)).toEqual([heading, `Check the spelling, or clear the search to see all 4 ${many}.`, "Clear search"]);
    expect(read(page, { ...typed, chip: true })).toEqual([heading, `Check the spelling, or clear the search and the filter to see all 4 ${many}.`, "Clear search and filters"]);
    expect(read(page, { left: 0, chip: true })).toEqual([filter, `Clear the filter to see all 4 ${many}.`, "Clear filter"]);
    expect(read(page, { ...typed, held: 1 })[1]).toBe(`Check the spelling, or clear the search to see the only ${one}.`);
    expect(read(page, { left: 0, chip: true, held: 1 })[1]).toBe(`Clear the filter to see the only ${one}.`);
  });
});

describe("a map that is opened", () => {
  it("opens, then is there", () => {
    expect(openingShown(pending)).toEqual({ is: "loading", sentence: "Opening the map…" });
    expect(openingShown(ready)).toEqual({ is: "list" });
  });

  it.each([
    ["no answer at all", { status: null, code: null, words: null }, "The server can’t be reached. Check your connection, then try again.", null],
    ["busy", { status: 503, code: null, words: "Not yet." }, "The server is busy. Try again in a moment.", "Not yet."],
    ["too long", { status: 504, code: null, words: null }, "The server did not answer in time. Try again in a moment.", "Request failed (504)"],
    ["anything else", {}, "Something went wrong on the server. Try again in a moment.", "The store is closed."],
  ] as [string, Partial<FailureFacts>, string, string | null][])("did not open: %s", (_what, facts, sentence, detail) => {
    expect(openingShown(failed(facts))).toEqual({ is: "failed", heading: "This map didn’t open", sentence, button: { does: "again", says: "Try again" }, detail });
  });
});

describe("the tables a layer can come from", () => {
  const ALL: ProjectScope = { kind: "all" };
  const TRAM: ProjectScope = { kind: "project", id: "tram" };
  const upload = { does: "add", says: "Upload a file" };
  const all = { does: "all", says: "Show all tables" };

  it.each([
    ["none anywhere", ALL, null, 0, 0, { heading: "No tables yet", sentence: "Upload a file, or take open data from Overture Maps or OpenStreetMap.", button: upload }],
    ["none anywhere, behind a project", TRAM, "Tram corridors", 0, 0, { heading: "No tables yet", sentence: "Upload a file, or take open data from Overture Maps or OpenStreetMap.", button: upload }],
    ["none in the picked project", TRAM, "Tram corridors", 5, 0, { heading: "No tables in Tram corridors", sentence: "Your other tables are not in this project.", button: all }],
    ["none in a project without a known name", TRAM, null, 5, 0, { heading: "No tables in this project", sentence: "Your other tables are not in this project.", button: all }],
    ["none outside the projects", { kind: "none" }, null, 5, 0, { heading: "Every table is in a project", button: all }],
    ["none in a project one is not in", { kind: "unreached" }, null, 5, 0, { sentence: "No tables in a project you’re not in.", button: all }],
  ] as [string, ProjectScope, string | null, number, number, object][])("%s", (_what, scope, name, held, offered, says) => {
    expect(tablesShown(scope, name, held, offered)).toEqual({ is: "empty", ...says });
  });

  it("are the list as soon as there is one", () => {
    for (const scope of [ALL, TRAM, { kind: "none" }, { kind: "unreached" }] as ProjectScope[]) {
      expect(tablesShown(scope, null, 5, 1)).toEqual({ is: "list" });
    }
  });
});
