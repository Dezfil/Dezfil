import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ALL_SCOPE, scopeRows, type ProjectScope } from "./model";
import { ScopeFilter, ScopeMenuRows } from "./ScopeFilter";

/**
 * The project filter's shared group: one's own projects first, then the
 * projects shared with one under a rule headed "Shared with you", each
 * with its owner's first name; Not in a project stays last. The projects
 * directory says each project's owner and the reader's role.
 */

const ada = { name: "Ada Okafor", sqlName: "ada" };
const bo = { name: "Bo Lindqvist", sqlName: "bo" };
const projects = [
  { id: "berlin", name: "Berlin housing study", role: "editor" as const, owner: ada },
  { id: "port", name: "Port traffic", role: "owner" as const, owner: bo },
  { id: "quay", name: "Quay survey", role: "owner" as const, owner: bo },
];
const items = [{ p: "berlin" }, { p: "berlin" }, { p: "port" }, { p: null }];
const rows = scopeRows(items, projects, (m: { p: string | null }) => (m.p ? [m.p] : []));

describe("the project filter's shared group", () => {
  it("lists one's own projects, then the shared ones with their owners, then unfiled", () => {
    expect(rows.map((r) => [r.id, r.count, r.shared ? r.owner : null])).toEqual([
      [ALL_SCOPE, 4, null],
      ["port", 1, null],
      ["quay", 0, null],
      ["berlin", 2, "Ada"],
      ["none", 1, null],
    ]);
  });

  it("draws a line and the group's heading before the first shared project, and a line before the unfiled row", () => {
    const html = renderToStaticMarkup(
      <ScopeMenuRows rows={rows} scope={{ kind: "all" }} onPick={() => {}} />,
    );
    expect(html.match(/Shared with you/g)).toHaveLength(1);
    expect(html.match(/role="separator"/g)).toHaveLength(2);
    const order = ["Port traffic", "Quay survey", 'role="separator"', "Shared with you", "Berlin housing study", "Ada", "Not in a project"]
      .map((text) => html.indexOf(text));
    expect(html.lastIndexOf('role="separator"')).toBeGreaterThan(html.indexOf("Ada"));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("draws no group when nothing is shared with one", () => {
    const own = scopeRows(items, projects.filter((p) => p.role === "owner"), (m: { p: string | null }) => (m.p ? [m.p] : []));
    const html = renderToStaticMarkup(<ScopeMenuRows rows={own} scope={{ kind: "all" }} onPick={() => {}} />);
    expect(html).not.toContain("Shared with you");
    // The one line left stands before the unfiled row.
    expect(html.match(/role="separator"/g)).toHaveLength(1);
  });
});

describe("what a screen reader has of the filter", () => {
  const drawn = (scope: ProjectScope) => renderToStaticMarkup(<ScopeFilter rows={rows} scope={scope} onPick={() => {}} />);
  const menu = (scope: ProjectScope) => renderToStaticMarkup(<ScopeMenuRows rows={rows} scope={scope} onPick={() => {}} />);

  it("is the picked project in the button's name, and none under All projects", () => {
    expect(drawn({ kind: "project", id: "port" })).toContain('aria-label="Filter by project: Port traffic"');
    expect(drawn({ kind: "none" })).toContain('aria-label="Filter by project: Not in a project"');
    expect(drawn({ kind: "project", id: "gone" })).toContain('aria-label="Filter by project: This project"');
    expect(drawn({ kind: "all" })).toContain('aria-label="Filter by project"');
  });

  it("is told which row is the current one, and only that", () => {
    for (const [scope, name] of [[{ kind: "project", id: "port" }, "Port traffic"], [{ kind: "all" }, "All projects"], [{ kind: "none" }, "Not in a project"]] as const) {
      const current = menu(scope).split("<button").filter((row) => row.includes('aria-current="true"'));
      expect(current).toHaveLength(1);
      expect(current[0]).toContain(name);
    }
    expect(menu({ kind: "project", id: "gone" })).not.toContain("aria-current");
  });
});

describe("the filter's face", () => {
  const face = (scope: ProjectScope, drawn = rows) =>
    renderToStaticMarkup(<ScopeFilter rows={drawn} scope={scope} onPick={() => {}} />).replace(/<svg.*?<\/svg>/g, "");

  it("keeps the count's place while the number is on its way, and says no number", () => {
    const waiting = face({ kind: "project", id: "port" }, scopeRows(null, projects, () => []));
    expect(waiting).toContain("Port traffic");
    expect(waiting).toMatch(/<span class="[^"]*faceCount[^"]*"><\/span>/);
    expect(waiting).not.toContain("data-scope-count");
    expect(face({ kind: "project", id: "port" })).toMatch(/faceCount[^"]*" data-scope-count="true">· 1</);
  });

  it("has no place for a count under All projects, which prints none", () => {
    expect(face({ kind: "all" })).not.toContain("faceCount");
  });

  it("says \"This project\" and looks picked for one it has no name for", () => {
    for (const scope of [{ kind: "project", id: "gone" }, { kind: "invalid" }] as const) {
      expect(face(scope)).toContain("This project");
      expect(face(scope)).toContain('data-on="true"');
    }
  });

  it("ticks the row that is picked, and none for a project it has no row for", () => {
    const ticks = (scope: ProjectScope) =>
      renderToStaticMarkup(<ScopeMenuRows rows={rows} scope={scope} onPick={() => {}} />).match(/activeRow/g)?.length ?? 0;
    expect([{ kind: "all" }, { kind: "none" }, { kind: "project", id: "port" }].map((s) => ticks(s as ProjectScope))).toEqual([1, 1, 1]);
    expect(ticks({ kind: "project", id: "gone" })).toBe(0);
    expect(ticks({ kind: "invalid" })).toBe(0);
  });
});
