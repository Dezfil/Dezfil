import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { HeaderCrumbs } from "./NavLinks";

/**
 * The header path's project segment on a filed map or workflow: when the
 * project is shared it carries the Projects page's people mark, and the
 * segment still leads to the project home. An unfiled map shows no project
 * segment and so no mark; a project nobody else reaches shows its name
 * alone.
 */

type Fact = { name: string; role?: "owner" | "editor" | "viewer"; owner?: { name: string; sqlName: string } };
const state = vi.hoisted(() => ({
  path: "/maps/m1",
  object: null as { name: string; projectId: string | null } | null,
  facts: new Map<string, Fact>(),
  people: new Map<string, { name: string; sqlName: string; role: "owner" | "editor" | "viewer"; deactivated: boolean }[]>(),
}));
vi.mock("next/navigation", () => ({ usePathname: () => state.path }));
vi.mock("@/components/shell/path-model", () => ({ usePathObject: () => state.object }));
vi.mock("@/components/shell/use-project-name", () => ({
  useProjectFact: (id: string | null) => (id ? (state.facts.get(id) ?? null) : null),
}));
vi.mock("@/components/sharing/use-project-people", () => ({
  useProjectPeople: (ids: string[]) => new Map(ids.flatMap((id) => (state.people.has(id) ? [[id, state.people.get(id)!]] : []))),
}));

const bo = { name: "Bo Lindqvist", sqlName: "bo" };
const ada = { name: "Ada Okafor", sqlName: "ada" };

describe("the header path's project segment", () => {
  it("carries the people count on a filed map whose project one shares, and still leads home", () => {
    state.object = { name: "Berth occupancy", projectId: "port" };
    state.facts = new Map([["port", { name: "Port traffic", role: "owner", owner: bo }]]);
    state.people = new Map([["port", [
      { name: "Bo Lindqvist", sqlName: "bo", role: "owner", deactivated: false },
      { name: "Ada Okafor", sqlName: "ada", role: "editor", deactivated: false },
    ]]]);
    const html = renderToStaticMarkup(<HeaderCrumbs />);
    const segment = html.slice(html.indexOf('href="/projects/port"'), html.indexOf("</a>"));
    expect(segment).toContain("Port traffic");
    expect(segment).toContain('data-people="sharing"');
    expect(segment).toContain('data-hint="Shared with Ada"');
  });

  it("carries the owner and one's role on a filed workflow in a project shared with one", () => {
    state.object = { name: "Permit geocoding", projectId: "berlin" };
    state.facts = new Map([["berlin", { name: "Berlin housing study", role: "viewer", owner: ada }]]);
    state.people = new Map();
    const html = renderToStaticMarkup(<HeaderCrumbs />);
    const segment = html.slice(html.indexOf('href="/projects/berlin"'), html.indexOf("</a>"));
    expect(segment).toContain("by Ada · Viewer");
  });

  it("names a project only its owner reaches without a mark", () => {
    state.object = { name: "Scratch", projectId: "quay" };
    state.facts = new Map([["quay", { name: "Quay survey", role: "owner", owner: bo }]]);
    state.people = new Map([["quay", [{ name: "Bo Lindqvist", sqlName: "bo", role: "owner", deactivated: false }]]]);
    const html = renderToStaticMarkup(<HeaderCrumbs />);
    expect(html).toContain("Quay survey");
    expect(html).not.toContain("data-people");
  });

  it("shows nothing new on an unfiled map", () => {
    state.object = { name: "Scratch", projectId: null };
    const html = renderToStaticMarkup(<HeaderCrumbs />);
    expect(html).not.toContain("/projects/");
    expect(html).not.toContain("data-people");
  });
});

describe("the path over an open map", () => {
  const path = (address: string, object: typeof state.object) => {
    state.path = address;
    state.object = object;
    state.facts = new Map([["berlin", { name: "Berlin cycling safety", role: "editor", owner: ada }]]);
    const html = renderToStaticMarkup(<HeaderCrumbs />);
    return { html, words: html.replace(/<title>.*?<\/title>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() };
  };
  const filed = { name: "Cyclist collisions 2025", projectId: "berlin" };

  it("holds the project with its mark and no section, and says a cut project's name in its hint", () => {
    const { html, words } = path("/maps/m1", filed);
    expect(words).toBe("Berlin cycling safety by Ada · Editor /");
    expect(html).toContain('title="Berlin cycling safety"');
    expect(html).toContain('title="by Ada · Editor"');
    expect(html).toContain("<nav");
    expect(html).toMatch(/<nav[^>]*data-open-item/);
  });

  it("is the map's name alone in no project: no section and no separator before it", () => {
    expect(path("/maps/m1", { name: "Scratch", projectId: null }).words).toBe("");
  });

  it.each([
    ["a map that has not opened, or broke", "/maps/m1", null, "Maps"],
    ["an open workflow", "/workflows/w1", filed, "Berlin cycling safety by Ada · Editor / Workflows"],
    ["a dataset", "/tables/t1", filed, "Berlin cycling safety by Ada · Editor / Data"],
  ])("leaves %s with its section", (_page, address, object, words) => {
    const shown = path(address, object);
    expect(shown.words).toBe(words);
    // Only over an item that is open does the path give way to a name.
    expect(shown.html.includes("data-open-item")).toBe(object !== null);
  });

  it("marks a project's name of a few letters, which is not cut", () => {
    state.path = "/maps/m1";
    state.object = { name: "Scratch", projectId: "quay" };
    state.facts = new Map([["quay", { name: "Quays", role: "owner", owner: bo }]]);
    expect(renderToStaticMarkup(<HeaderCrumbs />)).toContain("data-short");
    expect(path("/maps/m1", filed).html).not.toContain("data-short");
  });
});
