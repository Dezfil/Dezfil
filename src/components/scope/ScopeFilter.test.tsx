import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closePrivateState, openPrivateState } from "../auth/private-state";
import { HostElement } from "../testing/dom-host";
import { mountForm } from "../testing/field-host";
import { ALL_SCOPE, scopeRows, type ProjectScope } from "./model";
import { ScopeFilter, ScopeMenuRows } from "./ScopeFilter";

/**
 * The project filter's shared group: one's own projects first, then the
 * projects shared with one under a rule headed "Shared with you", each
 * with its owner beside it; then what is in no project and, while there is any,
 * what is in one the reader is not in. The projects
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
      ["unreached", 0, null],
    ]);
  });

  it("says who owns a shared project beside its name, and leaves the number alone at the end", () => {
    const html = renderToStaticMarkup(<ScopeMenuRows rows={rows} scope={{ kind: "all" }} onPick={() => {}} />);
    const said = html.split("<button").map((row) => row.slice(row.indexOf(">") + 1).replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]+>/g, "|").replace(/\|+/g, "|"));
    expect(said.find((row) => row.includes("Berlin housing study"))).toContain("|Berlin housing study| |by Ada|2|");
    expect(said.find((row) => row.includes("Port traffic"))).toContain("|Port traffic|1|");
  });

  it("ends on what is in a project the reader is not in, under the same line as Not in a project", () => {
    const some = scopeRows([...items, { p: "gone" }], projects, (m: { p: string | null }) => (m.p ? [m.p] : []));
    const html = renderToStaticMarkup(<ScopeMenuRows rows={some} scope={{ kind: "unreached" }} onPick={() => {}} />);
    expect(html.match(/role="separator"/g)).toHaveLength(2);
    expect(html.indexOf("In a project you’re not in")).toBeGreaterThan(html.indexOf("Not in a project"));
    expect(html.split("<button").at(-1)).toContain('aria-current="true"');
    expect(renderToStaticMarkup(<ScopeMenuRows rows={rows} scope={{ kind: "all" }} onPick={() => {}} />)).not.toContain("you’re not in");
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

describe("projects of one name", () => {
  const cy = { name: "Cy Haddad", sqlName: "cy" };
  const same = [
    { id: "t1", name: "Tram", role: "owner" as const, owner: bo },
    { id: "t2", name: "Tram", role: "owner" as const, owner: bo },
    { id: "t3", name: "Tram", role: "editor" as const, owner: ada },
    { id: "p1", name: "Port", role: "viewer" as const, owner: cy },
    { id: "p2", name: "Port", role: "viewer" as const, owner: cy },
    { id: "q", name: "Quay", role: "owner" as const, owner: bo },
  ];
  const person = (name: string, role: string) => ({ name, sqlName: name.toLowerCase(), role, deactivated: false });
  let page: ReturnType<typeof mountForm>;
  const asked: string[] = [];
  beforeEach(() => {
    openPrivateState("bo");
    asked.length = 0;
    page = mountForm();
    Object.assign(HostElement.prototype, { getBoundingClientRect: () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }) });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      asked.push(url);
      return Response.json({ people: [person("Bo", "owner"), ...(url.includes("t2") ? [person("Mara", "viewer")] : [])] });
    }));
  });
  afterEach(() => { page.unmount(); closePrivateState(); Reflect.deleteProperty(HostElement.prototype, "getBoundingClientRect"); vi.unstubAllGlobals(); });
  const drawnAs = (name: string) => page.all("span").filter((at) => at.className.includes(name)).map((at) => at.textContent);
  const draw = async (scope: ProjectScope) => {
    await page.render(<ScopeFilter rows={scopeRows([{ p: "t1" }], same, ({ p }) => [p])} scope={scope} onPick={() => {}} />);
    await page.settle();
  };

  it("are told apart by who is in them, or by a number, and the rest is asked nothing", async () => {
    await draw({ kind: "all" });
    await page.press(page.one("button"));
    expect(drawnAs("rowWords")).toEqual(["All projects", "Tram Only you", "Tram Shared with Mara", "Quay", "Tram by Ada", "Port by Cy · 1 of 2", "Port by Cy · 2 of 2", "Not in a project"]);
    expect(asked.sort()).toEqual(["/api/projects/t1/people", "/api/projects/t2/people"]);
  });

  it("and so is the one that is picked, on the button and in its name", async () => {
    await draw({ kind: "project", id: "t2" });
    expect(page.one("button").getAttribute("aria-label")).toBe("Filter by project: Tram (Shared with Mara)");
    expect([drawnAs("faceName"), drawnAs("faceMark")]).toEqual([["Tram"], ["(Shared with Mara)"]]);
    await draw({ kind: "project", id: "q" });
    expect([drawnAs("faceName"), drawnAs("faceMark")]).toEqual([["Quay"], []]);
  });
});

describe("what a screen reader has of the filter", () => {
  const drawn = (scope: ProjectScope) => renderToStaticMarkup(<ScopeFilter rows={rows} scope={scope} onPick={() => {}} />);
  const menu = (scope: ProjectScope) => renderToStaticMarkup(<ScopeMenuRows rows={rows} scope={scope} onPick={() => {}} />);

  it("is the picked project in the button's name, and none under All projects", () => {
    expect(drawn({ kind: "project", id: "port" })).toContain('aria-label="Filter by project: Port traffic"');
    expect(drawn({ kind: "none" })).toContain('aria-label="Filter by project: Not in a project"');
    expect(drawn({ kind: "unreached" })).toContain('aria-label="Filter by project: In a project you’re not in"');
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
