import type { MapOverview, TableListing } from "../api";
import { geometryChipLabel } from "../table-chips";
import { nodeWord, type WorkflowListing } from "../workflow-model";
import { addable, distinctProducers, type DependencyWire } from "./add-model";
import type { NotYours } from "./not-yours";
import { whereNames } from "./recent-model";
import type { FilingBases } from "./filing-intent";

/**
 * The project-first picker's pure model (the ruled): what is eligible
 * per tab, the search, the selection kept across tabs, and the one
 * composed membership change with its truthful summary. Bring-along
 * follows the shipped filing rules (add-model): a map brings its
 * datasets and their distinct workflow-origin producers, a workflow
 * brings the datasets it reads and writes, a dataset brings nothing.
 * Shared dependencies count and change once. It is a picker of one's own
 * work: it offers one's own maps, workflows and datasets, and brings only
 * one's own; another person's dependency is named as not one's to add and
 * never sent. The dialog only presents.
 */

export type PickKind = "map" | "workflow" | "dataset";

export type PickItem =
  | { kind: "map"; id: string; name: string; where: string[]; fact: string; map: MapOverview }
  | { kind: "workflow"; id: string; name: string; where: string[]; fact: string; workflow: WorkflowListing }
  | { kind: "dataset"; id: string; name: string; where: string[]; fact: string; table: TableListing };

export interface PickerLists {
  maps: PickItem[];
  workflows: PickItem[];
  datasets: PickItem[];
}

/** Everything not already in this project, per kind, in listing order;
 * builder-origin recipes never appear. */
export function pickerItems(input: {
  maps: MapOverview[];
  workflows: WorkflowListing[];
  tables: TableListing[];
  projectId: string;
  names: Map<string, string>;
  /** The signed-in person's SQL name: someone else's work is not theirs
   * to file, so it is not offered. */
  me?: string | null;
}): PickerLists {
  const { names, projectId, me = null } = input;
  const own = (item: { owner?: { sqlName: string } }) =>
    me === null || !item.owner || item.owner.sqlName === me;
  return {
    maps: input.maps
      .filter(own)
      .filter((m) => m.projectId !== projectId)
      .map((m) => ({
        kind: "map",
        id: m.id,
        name: m.name,
        where: whereNames([m.projectId], names),
        fact: `${m.layerCount} layer${m.layerCount === 1 ? "" : "s"}`,
        map: m,
      })),
    workflows: input.workflows
      .filter(own)
      .filter((w) => w.origin === "workflow" && w.projectId !== projectId)
      .map((w) => ({
        kind: "workflow",
        id: w.id,
        name: w.name,
        where: whereNames([w.projectId], names),
        fact: `${w.summary.nodes} ${nodeWord(w.summary.nodes)}`,
        workflow: w,
      })),
    datasets: input.tables
      .filter(own)
      .filter((t) => !t.projectIds.includes(projectId))
      .map((t) => ({
        kind: "dataset",
        id: t.id,
        name: t.name,
        where: whereNames(t.projectIds, names),
        fact: `${t.rowCount.toLocaleString("en-US")} rows · ${geometryChipLabel(t)}`,
        table: t,
      })),
  };
}

/** The rows matching the search, case-insensitively, by name. */
export function searchItems<T extends { name: string }>(
  items: T[],
  query: string,
): T[] {
  const q = query.trim().toLowerCase();
  return q ? items.filter((it) => it.name.toLowerCase().includes(q)) : items;
}

export interface Selection {
  maps: Set<string>;
  workflows: Set<string>;
  datasets: Set<string>;
}

export const emptySelection = (): Selection => ({
  maps: new Set(),
  workflows: new Set(),
  datasets: new Set(),
});

export function selectionCount(sel: Selection): number {
  return sel.maps.size + sel.workflows.size + sel.datasets.size;
}

/** A selected map's or workflow's dependency read, cached per object. */
export type DepsRead =
  | { status: "pending" }
  | { status: "failed"; error: string }
  | { status: "ready"; deps: DependencyWire[] };

export interface Composed {
  bases: FilingBases;
  members: { addMaps?: string[]; addRecipes?: string[]; addTables?: string[] };
  summary: { maps: number; workflows: number; datasets: number; brought: number };
  /** Selected maps and workflows whose bring-along set is not known:
   * confirmation waits on them, never files them with an empty set. */
  blocked: string[];
}

/** The destination's current members: what it already holds neither
 * counts as brought nor is sent again. */
export interface Members {
  workflows: ReadonlySet<string>;
  tables: ReadonlySet<string>;
}
const NO_MEMBERS: Members = { workflows: new Set(), tables: new Set() };

/** One truthful change: the selection plus every object it brings that
 * the project does not already hold, each counted and sent once. */
export function composeChange(
  sel: Selection,
  reads: Map<string, DepsRead>,
  held: Members = NO_MEMBERS,
  displayed: FilingBases = {},
): Composed {
  const bases: FilingBases = {};
  for (const id of sel.maps) if (displayed[`map:${id}`]) bases[`map:${id}`] = displayed[`map:${id}`];
  for (const id of sel.workflows) if (displayed[`workflow:${id}`]) bases[`workflow:${id}`] = displayed[`workflow:${id}`];
  const recipes = new Set<string>(sel.workflows);
  const tables = new Set<string>(sel.datasets);
  const blocked: string[] = [];
  const addTable = (id: string) => {
    if (!held.tables.has(id)) tables.add(id);
  };
  for (const id of sel.maps) {
    const read = reads.get(id);
    if (!read || read.status !== "ready") {
      blocked.push(id);
      continue;
    }
    const mine = read.deps.filter(addable);
    for (const d of mine) addTable(d.id);
    for (const p of distinctProducers(mine, new Set(mine.map((d) => d.id)))) {
      if (p.owned !== false && !held.workflows.has(p.id)) {
        recipes.add(p.id);
        if (p.editRevision && !bases[`workflow:${p.id}`]) bases[`workflow:${p.id}`] = p.editRevision;
      }
    }
  }
  for (const id of sel.workflows) {
    const read = reads.get(id);
    if (!read || read.status !== "ready") {
      blocked.push(id);
      continue;
    }
    for (const d of read.deps.filter(addable)) addTable(d.id);
  }
  const brought =
    [...recipes].filter((id) => !sel.workflows.has(id)).length +
    [...tables].filter((id) => !sel.datasets.has(id)).length;
  const members: Composed["members"] = {};
  if (sel.maps.size) members.addMaps = [...sel.maps];
  if (recipes.size) members.addRecipes = [...recipes];
  if (tables.size) members.addTables = [...tables];
  return {
    bases,
    members,
    summary: {
      maps: sel.maps.size,
      workflows: sel.workflows.size,
      datasets: sel.datasets.size,
      brought,
    },
    blocked,
  };
}

/** What comes along without being picked itself, each with what brings it, as
 * the change that is sent has it. */
export function comesWith(sel: Selection, reads: Map<string, DepsRead>, change: Composed["members"]): Map<string, string[]> {
  const own = new Set([...sel.workflows, ...sel.datasets]);
  const along = new Map<string, string[]>();
  for (const id of [...(change.addRecipes ?? []), ...(change.addTables ?? [])]) if (!own.has(id)) along.set(id, []);
  const from = (id: string, bringer: string) => { const by = along.get(id); if (by && !by.includes(bringer)) by.push(bringer); };
  for (const bringer of [...sel.maps, ...sel.workflows]) {
    const read = reads.get(bringer);
    if (read?.status !== "ready") continue;
    const mine = read.deps.filter(addable);
    for (const d of mine) from(d.id, bringer);
    if (sel.maps.has(bringer)) for (const p of distinctProducers(mine, new Set(mine.map((d) => d.id)))) from(p.id, bringer);
  }
  return along;
}

const word = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The footer's status: what is picked and what it brings. */
export function pickerStatus(summary: Composed["summary"]): string {
  const parts: string[] = [];
  if (summary.maps) parts.push(word(summary.maps, "map"));
  if (summary.workflows) parts.push(word(summary.workflows, "workflow"));
  if (summary.datasets) parts.push(word(summary.datasets, "dataset"));
  if (!parts.length) return "Nothing picked";
  if (summary.brought) parts.push(`${summary.brought} they bring`);
  return parts.join(" · ");
}

/** The confirm button's label: every object that will join, counted once,
 * and no count while there is none. */
export function pickerLabel(summary: Composed["summary"]): string {
  const total =
    summary.maps + summary.workflows + summary.datasets + summary.brought;
  return total === 0 ? "Add" : `Add ${word(total, "item")}`;
}

export const pickerTitle = (projectName: string): string => `Add items to ${projectName}`;

/** The line under the title: why the list is short, and that a map or a
 * workflow leaves the project it is in. */
export const PICKER_LINE =
  "Only your own work is listed. A map or workflow is in one project at a time, so adding it moves it here.";

const KIND_PLURAL: Record<keyof PickerLists, string> = { maps: "maps", workflows: "workflows", datasets: "datasets" };

/** A tab with nothing to offer: all of one's own work of the kind is in the
 * project, or there is none. `others`: somebody else is in it, or may be. */
export function pickerEmptyLine(tab: keyof PickerLists, others: boolean): string {
  const line = `You have no ${KIND_PLURAL[tab]} outside this project.`;
  return others ? `${line} Other people add their own.` : line;
}

/** What a picked map or workflow brings, by name: the datasets, and the
 * workflows that make the ones a map brings and move with it. And what would
 * come along if it were not somebody else's: named, never sent. What the
 * project holds already is in it, and neither moves nor stays out. */
export interface Along {
  brings: string[];
  workflows: { id: string; name: string }[];
  notYours: NotYours[];
}
export function bringAlong(
  kind: PickKind,
  deps: DependencyWire[],
  held: Members = NO_MEMBERS,
): Along {
  const mine = deps.filter(addable);
  const makers = kind === "map" ? distinctProducers(mine, new Set(mine.map((d) => d.id))) : [];
  return {
    brings: mine.map((d) => d.name),
    workflows: makers.filter((p) => addable(p) && !held.workflows.has(p.id)).map(({ id, name }) => ({ id, name })),
    notYours: [
      ...deps.filter((d) => !addable(d) && !held.tables.has(d.id)).map((d) => ({ kind: "dataset" as const, name: d.name, owner: d.owner })),
      ...makers.filter((p) => !addable(p) && !held.workflows.has(p.id)).map((p) => ({ kind: "workflow" as const, name: p.name, owner: p.owner })),
    ],
  };
}

/** What comes along, said in the picked thing's row. A workflow is in one
 * project at a time, so the project it leaves is named with it. */
export function broughtLine({ brings, workflows }: Pick<Along, "brings" | "workflows">, leaves: (workflowId: string) => string | null): string | null {
  const joins = workflows.filter((w) => leaves(w.id) === null).map((w) => w.name);
  const brought = [
    brings.length ? brings.join(", ") : null,
    joins.length ? `the workflow${joins.length === 1 ? "" : "s"} ${joins.join(", ")}` : null,
  ].filter((part) => part !== null);
  const said = [
    ...(brought.length ? [`brings ${brought.join(" and ")}`] : []),
    ...workflows.filter((w) => leaves(w.id) !== null).map((w) => `moves the workflow ${w.name} out of ${leaves(w.id)}`),
  ];
  return said.length ? said.join(" · ") : null;
}
