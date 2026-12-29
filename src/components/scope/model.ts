/**
 * The project scope's shared model: the address vocabulary mirrors the
 * documented listing query — omission is All projects, `none` is Not in
 * a project, `unreached` is one's own work in a project one is not in, any
 * other non-empty value is that project's identity, and an empty value
 * stays invalid (it is sent through and refused, never silently
 * widened). Counts and the heading's second line derive here,
 * membership treated many-to-many with no preference.
 */

import { NO_PROJECT, UNREACHED_PROJECT } from "@/lib/project-filter";
import { firstName } from "../sharing/people";

export type ProjectScope =
  | { kind: "all" }
  | { kind: "none" }
  | { kind: "unreached" }
  | { kind: "project"; id: string }
  | { kind: "invalid" };

export function parseScope(raw: string | null): ProjectScope {
  if (raw === null) return { kind: "all" };
  if (raw === "") return { kind: "invalid" };
  if (raw === NO_PROJECT) return { kind: "none" };
  if (raw === UNREACHED_PROJECT) return { kind: "unreached" };
  return { kind: "project", id: raw };
}

/** The address value to write; null removes the parameter (All). */
export function scopeParam(scope: ProjectScope): string | null {
  if (scope.kind === "none") return NO_PROJECT;
  if (scope.kind === "unreached") return UNREACHED_PROJECT;
  if (scope.kind === "project") return scope.id;
  return null;
}

/** One string for what is picked. A project may have any id, "all" among
 * them, so the kind is part of it. */
export const scopeKey = (scope: ProjectScope): string => `${scope.kind}:${scopeParam(scope) ?? ""}`;

/** The three reads behind a list with this filter, as a failure names the
 * one it was: the projects' names, the whole list, the picked project's. */
export const SCOPE_READS = { projects: "projects", all: "all", picked: "picked" } as const;

/** The row of All projects. An empty value, because a project can have any
 * other: one whose id is "all" is a project like the rest. */
export const ALL_SCOPE = "";

export interface ScopeRow {
  id: string; // ALL_SCOPE | NO_PROJECT | UNREACHED_PROJECT | a project id
  name: string;
  /** None until a whole list has said how many: a 0 is only ever a known 0. */
  count: number | null;
  /** A project someone else owns and shares with the reader. */
  shared?: true;
  /** That project's owner, by first name. */
  owner?: string;
}

/** A project as the directory names it: the reader's role and the owner
 * arrive with every project the reader reaches. */
export interface ScopeProject {
  id: string;
  name: string;
  role?: "owner" | "editor" | "viewer";
  owner?: { name: string; sqlName: string };
  /** The owner's account is deactivated: nobody can add to the project. */
  ownerDeactivated?: boolean;
}

/** The project that is picked, once the directory has it. */
export function pickedProject(
  scope: ProjectScope,
  projects: readonly ScopeProject[] | null | undefined,
): ScopeProject | null {
  if (scope.kind !== "project") return null;
  return projects?.find((p) => p.id === scope.id) ?? null;
}

/** The scope a row of the filter stands for. */
export function scopeOfRow(id: string): ProjectScope {
  return id === ALL_SCOPE ? { kind: "all" } : parseScope(id);
}

/** What a row prints beside its name, on the control's face and in its
 * menu: All projects prints nothing, whatever its value; every other
 * row prints its number, a count of zero and a count that happens to
 * equal the workspace total included. The distinction drawn in the field
 * is WHICH SCOPE IS SELECTED, so the rule reads the row's identity and
 * never its value. It lives here, on the model the control reads, so
 * the three lists and the add-layer catalog's two views inherit it
 * without a second edit. */
export function printedCount(row: {
  id: string | null;
  count: number | null;
}): number | null {
  return row.id === ALL_SCOPE ? null : row.count;
}

/** What the rows that are no project read, and a project that has no name. */
const FACE = { all: "All projects", none: "Not in a project", unreached: "In a project you’re not in", project: "This project" };

/** The filter's rows: All, the reader's own projects, the projects
 * shared with them (each with its owner's first name), Not in a
 * project, and what is in a project they are not in; zero counts included.
 * `membershipOf` returns every project an item is in; empty means unfiled. A
 * dataset therefore counts in each of its projects that has a row, once in
 * the last row however many it is in that have none, and as unfiled only with
 * none at all: no item is in no row. What has not been read yet is null:
 * without the items the rows stand without counts, and without the projects
 * the rows that need no name stand alone and nobody can say what is in a
 * project that has none. */
export function scopeRows<T>(
  items: T[] | null,
  projects: ScopeProject[] | null,
  membershipOf: (item: T) => string[],
): ScopeRow[] {
  const perProject = new Map<string, number>();
  const reached = projects && new Set(projects.map((p) => p.id));
  let unfiled = 0;
  let unreached = 0;
  for (const item of items ?? []) {
    const memberships = membershipOf(item);
    if (memberships.length === 0) unfiled += 1;
    if (reached && inUnreached(memberships, reached)) unreached += 1;
    for (const id of memberships) {
      perProject.set(id, (perProject.get(id) ?? 0) + 1);
    }
  }
  const sharedWithReader = (p: ScopeProject) => !!p.role && p.role !== "owner";
  const row = (p: ScopeProject): ScopeRow => {
    const base = { id: p.id, name: p.name, count: items && (perProject.get(p.id) ?? 0) };
    if (!sharedWithReader(p)) return base;
    const owner = p.owner ? firstName(p.owner.name) : null;
    return owner ? { ...base, shared: true, owner } : { ...base, shared: true };
  };
  const named = projects ?? [];
  return [
    { id: ALL_SCOPE, name: FACE.all, count: items && items.length },
    ...named.filter((p) => !sharedWithReader(p)).map(row),
    ...named.filter(sharedWithReader).map(row),
    { id: NO_PROJECT, name: FACE.none, count: items && unfiled },
    { id: UNREACHED_PROJECT, name: FACE.unreached, count: items && reached && unreached },
  ];
}

/** The rows the menu lists. The one for projects the reader is not in is there
 * only while something is in it: most people never have any. */
export const menuRows = (rows: readonly ScopeRow[]): ScopeRow[] =>
  rows.filter((row) => row.id !== UNREACHED_PROJECT || !!row.count);

/** Whether one of an item's projects is one the reader is not in. */
const inUnreached = (projectIds: readonly string[], reached: ReadonlySet<string>) => projectIds.some((id) => !reached.has(id));

/** Whether an item in these projects still belongs under what is picked, among
 * the projects the reader is in: a list lets go at once of what leaves it. */
export function inScope(scope: ProjectScope, projectIds: readonly string[], projects: readonly { id: string }[]): boolean {
  if (scope.kind === "project") return projectIds.includes(scope.id);
  if (scope.kind === "none") return projectIds.length === 0;
  return scope.kind !== "unreached" || inUnreached(projectIds, new Set(projects.map((p) => p.id)));
}

/** The active row for the control's face. A project that has no row, since
 * its name has not arrived or it cannot be opened, reads "This project" and
 * never "All projects": the list below is not everything. */
export function activeRow(
  rows: ScopeRow[],
  scope: ProjectScope,
): { id: string | null; name: string; count: number | null } {
  if (scope.kind === "invalid") return { id: null, name: "This project", count: null };
  const id = scopeParam(scope) ?? ALL_SCOPE;
  const row = rows.find((r) => r.id === id);
  return row ?? { id, name: FACE[scope.kind], count: null };
}

/** The heading's second line: a scope names itself and what it holds, an
 * empty project included ("0 in Berlin"). With no scope there is no line,
 * and what a search leaves of the list is the toolbar's to say, since a line
 * that comes and goes here would move the toolbar while one types. */
export function headingLine(
  scope: ProjectScope,
  scopeName: string | null,
  total: number,
): string | null {
  if (scope.kind === "project") return `${total} in ${scopeName ?? "this project"}`;
  if (scope.kind === "unreached") return `${total} in ${unreachedProjects(1)}`;
  return scope.kind === "none" ? `${total} not in a project` : null;
}

/** Projects the reader is not in, said without a name and in the same words
 * everywhere: one's own work stays filed in a project one has left or was
 * taken out of until one takes it out, and the directory, which lists the
 * projects one is in, has no name for it. */
export function unreachedProjects(count: number): string {
  return count === 1 ? "a project you’re not in" : `${count} projects you’re not in`;
}

/** Who still sees one's own work in projects one is not in. */
export const stillSeen = (noun: string, count: number) => `${count === 1 ? "Its" : "Their"} people still see this ${noun}.`;

/** The same with the way out, where a card or a row says that it is so. */
const stillSeenHint = (noun: string, count: number) => `${stillSeen(noun, count)} The folder button takes it out.`;

/** What a map's or a workflow's card and row say of the project it is in: the
 * words drawn, the phrase read aloud for them, and a hint where the words
 * leave open what they mean. Null for work in no project. */
export function projectFact(
  projectId: string | null,
  projects: readonly { id: string; name: string }[],
  noun: "map" | "workflow",
): { text: string; said: string; hint: string | null } | null {
  if (!projectId) return null;
  const name = projects.find((p) => p.id === projectId)?.name;
  if (name !== undefined) return { text: name, said: `Project: ${name}`, hint: null };
  const hint = stillSeenHint(noun, 1);
  return { text: `in ${unreachedProjects(1)}`, said: `In ${unreachedProjects(1)}. ${hint}`, hint };
}

/** Membership identities as words: the names the directory knows,
 * alphabetical so order asserts nothing, then any it does not know as
 * projects the reader is not in. */
export function membershipNames(
  ids: readonly string[],
  names: ReadonlyMap<string, string>,
): string[] {
  const named = ids
    .map((id) => names.get(id))
    .filter((n): n is string => typeof n === "string")
    .sort((a, b) => a.localeCompare(b));
  const unreached = new Set(ids.filter((id) => !names.has(id))).size;
  return unreached ? [...named, unreachedProjects(unreached)] : named;
}

/** The dataset row's Project cell: under a
 * named scope the scope itself is the context, so the cell names only the OTHER memberships ("also
 * in..."); elsewhere every membership is
 * a peer, alphabetical so order asserts nothing; none reads unfiled, and
 * only none: a membership the directory cannot name is a project the
 * reader is not in, and the hint says who sees it there. */
export function datasetProjectFact(
  projectIds: string[],
  scope: ProjectScope,
  names: Map<string, string>,
): { text: string; none: boolean; hint?: string } {
  // Identity is the ID: names are legitimately non-unique, so the
  // scope is excluded BY ID before any name resolves — a same-named
  // sibling membership must survive into the label.
  if (projectIds.length === 0) return { text: "not in a project", none: true };
  const ids = scope.kind === "project" ? projectIds.filter((id) => id !== scope.id) : projectIds;
  const said = membershipNames(ids, names);
  if (said.length === 0) return { text: "", none: false };
  const unreached = new Set(ids.filter((id) => !names.has(id))).size;
  // Beside a project with a name, "its people" would be that one's.
  const hint = said.length === 1
    ? stillSeenHint("dataset", unreached)
    : `The people of ${unreachedProjects(unreached)} still see this dataset. The folder button takes it out of there.`;
  const before = scope.kind === "project" ? "also in " : unreached && said.length === 1 ? "in " : "";
  return { text: before + said.join(", "), none: false, ...(unreached ? { hint } : {}) };
}

/** The New/Add tile's sub-line: the
 * scope the new object will take under a named or unfiled scope, else the
 * list's own unscoped sentence. Nothing can be put into a project one is not
 * in, so what is made while those are picked is in none, and the tile says
 * so. One model for the three lists. */
export function tileSubLine(
  kind: "map" | "workflow" | "data",
  scope: ProjectScope,
  scopeName: string | null,
): string {
  if (scope.kind === "project") return `in ${scopeName ?? "this project"}`;
  if (scope.kind === "none" || scope.kind === "unreached") return "not in a project";
  if (kind === "map") return "Start from a blank map";
  if (kind === "workflow") return "Start from a blank canvas";
  return "Upload a file or import from a source";
}
