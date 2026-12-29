import type { TableListing } from "../api";
import type { CanvasGraph } from "./graph";
import { heldTableIds, ownedByReader } from "./home-names";

/**
 * What the pane's Sources lists, and in which groups: the reader's own tables,
 * what the reader's tools made, and what other people share with them. The
 * builder's pickers keep their own groups (derived-tables.ts).
 */

export interface SourceGroup {
  key: "tables" | "outputs" | "shared";
  /** The eyebrow above the group. */
  label: string;
  tables: TableListing[];
}

/**
 * The listing without this workflow's own results, which are on the canvas as
 * its steps. A step can have a result of each person who ran it: everybody
 * else's are left out too, except one that somebody put on the canvas as a
 * source.
 */
export function listedSources(tables: readonly TableListing[], graph: CanvasGraph): TableListing[] {
  const steps = graph.members.flatMap((m) => (m.kind === "node" ? [m.step] : []));
  const shown = new Set(steps.flatMap((s) => (s.output ? [s.output.id] : [])));
  const others = new Set(steps.flatMap((s) => (s.otherOutputs ?? []).map((o) => o.id)));
  const held = heldTableIds(graph);
  return tables.filter((t) => !shown.has(t.id) && (!others.has(t.id) || held.has(t.id)));
}

/** The groups with something in them. One's own keep the listing's order; the
 * shared ones go by the name shown, which begins with the person's. */
export function sourceGroups(tables: readonly TableListing[], reader: string | null, shownName: (table: TableListing) => string): SourceGroup[] {
  const own = tables.filter((t) => ownedByReader(t, reader));
  const shared = tables.filter((t) => !own.includes(t));
  const groups: SourceGroup[] = [
    { key: "tables", label: "Your tables", tables: own.filter((t) => t.source !== "operation") },
    { key: "outputs", label: "Your tool outputs", tables: own.filter((t) => t.source === "operation") },
    { key: "shared", label: "Shared with you", tables: shared.sort((a, b) => shownName(a).localeCompare(shownName(b))) },
  ];
  return groups.filter((g) => g.tables.length > 0);
}
