import { describe, it, expect } from "vitest";
import {
  ALL_SCOPE,
  activeRow,
  datasetProjectFact,
  headingLine,
  inScope,
  menuRows,
  parseScope,
  printedCount,
  projectFact,
  scopeParam,
  scopeOfRow,
  scopeRows,
  tileSubLine,
} from "./model";

/** The scope model. */

describe("address interpretation mirrors the listing vocabulary", () => {
  it("distinguishes missing, unfiled, unreached, named and empty-invalid", () => {
    expect(parseScope(null)).toEqual({ kind: "all" });
    expect(parseScope("none")).toEqual({ kind: "none" });
    expect(parseScope("unreached")).toEqual({ kind: "unreached" });
    expect(parseScope("p-1")).toEqual({ kind: "project", id: "p-1" });
    // Empty stays invalid: it is refused downstream, never widened.
    expect(parseScope("")).toEqual({ kind: "invalid" });
  });

  it("writes back the same vocabulary, removing the parameter for All", () => {
    expect(scopeParam({ kind: "all" })).toBeNull();
    expect(scopeParam({ kind: "none" })).toBe("none");
    expect(scopeParam({ kind: "unreached" })).toBe("unreached");
    expect(scopeParam({ kind: "project", id: "p-1" })).toBe("p-1");
  });
});

describe("the popover rows", () => {
  const projects = [
    { id: "a", name: "Berlin" },
    { id: "b", name: "Atlas" },
    { id: "c", name: "Empty shelf" },
  ];

  it("counts single-membership objects per project, zero-count projects included", () => {
    const rows = scopeRows(
      [{ p: "a" }, { p: "a" }, { p: "b" }, { p: null }],
      projects,
      (m: { p: string | null }) => (m.p ? [m.p] : []),
    );
    expect(rows.map((r) => [r.id, r.count])).toEqual([
      [ALL_SCOPE, 4],
      ["a", 2],
      ["b", 1],
      ["c", 0],
      ["none", 1],
      ["unreached", 0],
    ]);
  });

  it("counts a shared dataset in every membership and as unfiled only with none", () => {
    const rows = scopeRows(
      [{ ids: ["a", "b"] }, { ids: [] }],
      projects,
      (t: { ids: string[] }) => t.ids,
    );
    expect(rows.map((r) => [r.id, r.count])).toEqual([
      [ALL_SCOPE, 2],
      ["a", 1],
      ["b", 1],
      ["c", 0],
      ["none", 1],
      ["unreached", 0],
    ]);
  });

  it.each([
    ["maps, each in one project or none", [["a"], ["ghost"], [], ["wraith"], ["b"]], [5, 1, 1, 0, 1, 2]],
    // Three of the four datasets are in a project the reader is not in, one of
    // them twice, and each counts once there beside the projects it names.
    ["datasets in several projects at once", [["a", "ghost"], ["ghost", "wraith"], ["a", "b", "ghost"], ["b"]], [4, 2, 2, 0, 0, 3]],
    ["nothing of one's own", [["a"], []], [2, 1, 0, 0, 1, 0]],
  ])("puts every item in at least one row: %s", (_what, items, counts) => {
    const rows = scopeRows(items, projects, (ids) => ids);
    expect(rows.map((r) => r.count)).toEqual(counts);
    // Each row counts what picking it shows, and no item is in none of them.
    for (const row of rows) expect(items.filter((ids) => inScope(scopeOfRow(row.id), ids, projects))).toHaveLength(row.count!);
    for (const ids of items) expect(rows.slice(1).some((row) => inScope(scopeOfRow(row.id), ids, projects))).toBe(true);
  });

  it("lists the last row only while something is in it", () => {
    const names = (items: string[][] | null) => menuRows(scopeRows(items, projects, (ids: string[]) => ids)).map((r) => r.name);
    const always = ["All projects", "Berlin", "Atlas", "Empty shelf", "Not in a project"];
    expect(names([["ghost"], ["a"]])).toEqual([...always, "In a project you’re not in"]);
    expect(names([["a"], []])).toEqual(always);
    // Before the whole list is read nobody can say.
    expect(names(null)).toEqual(always);
  });

  it("membership order changes no count", () => {
    const forward = scopeRows([{ ids: ["a", "b"] }], projects, (t: { ids: string[] }) => t.ids);
    const reversed = scopeRows([{ ids: ["b", "a"] }], projects, (t: { ids: string[] }) => t.ids);
    expect(forward).toEqual(reversed);
  });

  it("the active row follows the scope", () => {
    const rows = scopeRows([], projects, () => []);
    expect(activeRow(rows, { kind: "all" }).id).toBe(ALL_SCOPE);
    expect(activeRow(rows, { kind: "none" }).id).toBe("none");
    // Its face stays when the last item has left it, though the menu has no row.
    expect(activeRow(rows, { kind: "unreached" })).toMatchObject({ id: "unreached", name: "In a project you’re not in", count: 0 });
    expect(activeRow(rows, { kind: "project", id: "b" }).name).toBe("Atlas");
  });

  it("a project without a name yet, a gone one and an empty address read \"This project\", never All projects", () => {
    const early = scopeRows(null, null, () => []);
    const rows = scopeRows([], projects, () => []);
    expect([
      activeRow(early, { kind: "project", id: "b" }),
      activeRow(rows, { kind: "project", id: "ghost" }),
      activeRow(rows, { kind: "invalid" }),
    ]).toEqual([
      { id: "b", name: "This project", count: null },
      { id: "ghost", name: "This project", count: null },
      { id: null, name: "This project", count: null },
    ]);
  });

  it("stands without counts until a whole list has been read, and without projects until they have", () => {
    const counts = (rows: ReturnType<typeof scopeRows>) => rows.map((r) => [r.name, r.count]);
    expect(counts(scopeRows(null, projects, () => []))).toEqual([
      ["All projects", null], ["Berlin", null], ["Atlas", null], ["Empty shelf", null], ["Not in a project", null], ["In a project you’re not in", null],
    ]);
    expect(counts(scopeRows([{ ids: ["a"] }, { ids: [] }], null, (t: { ids: string[] }) => t.ids))).toEqual([
      ["All projects", 2], ["Not in a project", 1], ["In a project you’re not in", null],
    ]);
  });

  it("a project whose id is \"all\" is a project, and All projects is not it", () => {
    const rows = scopeRows([{ p: "all" }, { p: null }], [{ id: "all", name: "All of Berlin" }], (m: { p: string | null }) => (m.p ? [m.p] : []));
    expect(rows.map((r) => [r.name, scopeOfRow(r.id)])).toEqual([
      ["All projects", { kind: "all" }],
      ["All of Berlin", { kind: "project", id: "all" }],
      ["Not in a project", { kind: "none" }],
      ["In a project you’re not in", { kind: "unreached" }],
    ]);
    expect(activeRow(rows, { kind: "all" }).name).toBe("All projects");
    expect(activeRow(rows, { kind: "project", id: "all" })).toMatchObject({ name: "All of Berlin", count: 1 });
    expect(rows.map(printedCount)).toEqual([null, 1, 1, 0]);
  });
});

describe("what a row prints (behaviors 3 to 5)", () => {
  const projects = [
    { id: "a", name: "Berlin" },
    { id: "b", name: "Atlas" },
    { id: "c", name: "Empty shelf" },
  ];

  it("All projects prints nothing; every other row keeps its number, zero included", () => {
    const rows = scopeRows(
      [{ p: "a" }, { p: "a" }, { p: "b" }, { p: null }],
      projects,
      (m: { p: string | null }) => (m.p ? [m.p] : []),
    );
    expect(rows.map((r) => [r.id, printedCount(r)])).toEqual([
      [ALL_SCOPE, null],
      // A named project, a second one, and a project at zero.
      ["a", 2],
      ["b", 1],
      ["c", 0],
      // Not in a project keeps its number too.
      ["none", 1],
      ["unreached", 0],
    ]);
  });

  it("a project holding every item still prints its count: the rule reads identity, not value", () => {
    const rows = scopeRows(
      [{ p: "a" }, { p: "a" }, { p: "a" }],
      projects,
      (m: { p: string | null }) => (m.p ? [m.p] : []),
    );
    const all = rows.find((r) => r.id === ALL_SCOPE)!;
    const berlin = rows.find((r) => r.id === "a")!;
    // One comparison, so a defect is proven against both halves: the two
    // counts are equal, and only the All row goes silent.
    expect({
      equal: berlin.count === all.count,
      all: printedCount(all),
      berlin: printedCount(berlin),
    }).toEqual({ equal: true, all: null, berlin: 3 });
  });

  it("the same rule answers for the face, whichever scope is active", () => {
    const rows = scopeRows(
      [{ p: "a" }, { p: null }],
      projects,
      (m: { p: string | null }) => (m.p ? [m.p] : []),
    );
    // Every scope in one comparison, so a defect is proven against each
    // rather than against whichever comes first.
    expect({
      all: printedCount(activeRow(rows, { kind: "all" })),
      named: printedCount(activeRow(rows, { kind: "project", id: "a" })),
      zero: printedCount(activeRow(rows, { kind: "project", id: "c" })),
      unfiled: printedCount(activeRow(rows, { kind: "none" })),
      // An unknown or refused scope has no row, so it prints nothing.
      ghost: printedCount(activeRow(rows, { kind: "project", id: "ghost" })),
      invalid: printedCount(activeRow(rows, { kind: "invalid" })),
      // Before the world answers there are no rows and no count either.
      pending: printedCount(activeRow([], { kind: "all" })),
    }).toEqual({
      all: null,
      named: 1,
      zero: 0,
      unfiled: 1,
      ghost: null,
      invalid: null,
      pending: null,
    });
  });
});

describe("the heading's second line: only when it says something new", () => {
  const berlin = { kind: "project", id: "a" } as const;

  it("is silent with no scope, and for an address that names none", () => {
    expect(headingLine({ kind: "all" }, null, 12)).toBeNull();
    expect(headingLine({ kind: "all" }, null, 0)).toBeNull();
    expect(headingLine({ kind: "invalid" }, null, 3)).toBeNull();
  });

  it("names the project and what it holds, an empty one included", () => {
    expect(headingLine(berlin, "Berlin", 6)).toBe("6 in Berlin");
    expect(headingLine(berlin, "Berlin", 0)).toBe("0 in Berlin");
    expect(headingLine({ kind: "none" }, null, 3)).toBe("3 not in a project");
    expect(headingLine({ kind: "unreached" }, null, 1)).toBe("1 in a project you’re not in");
    // A scope whose name has not resolved still names itself the way the
    // New tile does.
    expect(headingLine(berlin, null, 2)).toBe("2 in this project");
  });
});

describe("the dataset Project cell", () => {
  const names = new Map([
    ["a", "Berlin"],
    ["b", "Atlas"],
  ]);

  it("lists every membership alphabetically outside a named scope", () => {
    expect(datasetProjectFact(["a", "b"], { kind: "all" }, names)).toEqual({
      text: "Atlas, Berlin",
      none: false,
    });
    expect(datasetProjectFact(["b", "a"], { kind: "all" }, names)).toEqual({
      text: "Atlas, Berlin",
      none: false,
    });
  });

  it("under a named scope names only the other memberships", () => {
    const scope = { kind: "project", id: "a" } as const;
    expect(datasetProjectFact(["a", "b"], scope, names).text).toBe(
      "also in Atlas",
    );
    expect(datasetProjectFact(["a"], scope, names).text).toBe("");
  });

  it("keeps a same-named sibling membership: identity is the id", () => {
    const dupes = new Map([
      ["a", "Berlin"],
      ["twin", "Berlin"],
    ]);
    expect(
      datasetProjectFact(["a", "twin"], { kind: "project", id: "a" }, dupes)
        .text,
    ).toBe("also in Berlin");
  });

  it("reads unfiled with no membership alone, and says a project the reader is not in without naming it", () => {
    expect(datasetProjectFact([], { kind: "none" }, names)).toEqual({
      text: "not in a project",
      none: true,
    });
    // One's own dataset still filed in a project one was removed from: the
    // directory has no name for it, and it is not in no project.
    expect(
      datasetProjectFact(["ghost", "b"], { kind: "all" }, names).text,
    ).toBe("Atlas, a project you’re not in");
    expect(
      datasetProjectFact(["a", "ghost"], { kind: "project", id: "a" }, names)
        .text,
    ).toBe("also in a project you’re not in");
  });

  const OUT = "The folder button takes it out";
  it.each([
    ["one it is not in", ["ghost"], "in a project you’re not in", `Its people still see this dataset. ${OUT}.`],
    ["two", ["ghost", "wraith"], "in 2 projects you’re not in", `Their people still see this dataset. ${OUT}.`],
    ["one beside a project with a name", ["ghost", "b"], "Atlas, a project you’re not in", `The people of a project you’re not in still see this dataset. ${OUT} of there.`],
    ["two beside one", ["ghost", "b", "wraith"], "Atlas, 2 projects you’re not in", `The people of 2 projects you’re not in still see this dataset. ${OUT} of there.`],
  ])("says who still sees a dataset in %s", (_what, ids, text, hint) => {
    for (const kind of ["all", "unreached"] as const) expect(datasetProjectFact(ids, { kind }, names)).toEqual({ text, none: false, hint });
  });

  it("says it under a named scope of what the cell names, and gives no hint without one", () => {
    const scope = { kind: "project", id: "a" } as const;
    expect(datasetProjectFact(["a", "ghost"], scope, names).hint).toBe(`Its people still see this dataset. ${OUT}.`);
    expect(datasetProjectFact(["a", "b"], scope, names)).not.toHaveProperty("hint");
    expect(datasetProjectFact(["a", "b"], { kind: "all" }, names)).not.toHaveProperty("hint");
  });
});

describe("the project on a card and in a map's row", () => {
  const projects = [{ id: "a", name: "Berlin" }];
  it("is its name, nothing for none, and one the reader is not in with who still sees the item", () => {
    expect(projectFact("a", projects, "map")).toEqual({ text: "Berlin", said: "Project: Berlin", hint: null });
    expect(projectFact(null, projects, "map")).toBeNull();
    expect(projectFact("ghost", projects, "map")).toEqual({
      text: "in a project you’re not in",
      said: "In a project you’re not in. Its people still see this map. The folder button takes it out.",
      hint: "Its people still see this map. The folder button takes it out.",
    });
    expect(projectFact("ghost", projects, "workflow")!.hint).toContain("this workflow");
  });
});

describe("the New/Add tile's scope sentence (the 12-A tile)", () => {
  it("keeps the shipped sentences for Maps and Workflows and gives Data the same forms", () => {
    expect(tileSubLine("map", { kind: "all" }, null)).toBe("Start from a blank map");
    expect(tileSubLine("workflow", { kind: "all" }, null)).toBe("Start from a blank canvas");
    expect(tileSubLine("data", { kind: "all" }, null)).toBe(
      "Upload a file or import from a source",
    );
    for (const kind of ["map", "workflow", "data"] as const) {
      expect(tileSubLine(kind, { kind: "none" }, null)).toBe("not in a project");
      // Nothing can be put into a project one is not in: what is made there is in none.
      expect(tileSubLine(kind, { kind: "unreached" }, null)).toBe("not in a project");
      expect(tileSubLine(kind, { kind: "project", id: "p" }, "Berlin")).toBe("in Berlin");
      expect(tileSubLine(kind, { kind: "project", id: "p" }, null)).toBe("in this project");
    }
    // An invalid scope is refused downstream; the tile keeps the unscoped sentence.
    expect(tileSubLine("data", { kind: "invalid" }, null)).toBe(
      "Upload a file or import from a source",
    );
  });
});
