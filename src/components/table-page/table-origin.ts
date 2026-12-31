import { csvRecord } from "@/lib/csv-columns";
import type { ResolvedInput } from "@/lib/operations/provenance";
import type { DataTable } from "../api";
import { stepsByOutput } from "../builder/drawer/derived-tables";
import type { RecipeSummary } from "../builder/drawer/recipe-model";
import { saidOf, type Said } from "@/lib/query/plain-engine";
import { templateSentence } from "../template-sentence";

/**
 * The two lines under a table's name: where it comes from, and how it stands
 * to that. When it came stands in the chip above them, once. Somebody else's
 * table tells less, and the lines say nothing they would have to guess.
 */

type OriginTable = Pick<DataTable, "source" | "sourceParams" | "sourceFilename">;

/** A tool's name as Tools shows it; its id in words until the names are read. */
export function toolName(id: string, tools: readonly { id: string; label: string }[] | null = null): string {
  const label = tools?.find((tool) => tool.id === id)?.label;
  if (label) return label;
  const words = id.replace(/_/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : "a tool";
}

/** The tables a result was made from that the reader can open: by what the
 * page resolved, else as the record names them. */
function inputNames(table: OriginTable, inputs: readonly ResolvedInput[] | null | undefined): string[] {
  if (inputs) return inputs.filter((input) => !input.missing).map((input) => input.currentName ?? input.name);
  const recorded = table.sourceParams?.inputs;
  if (!Array.isArray(recorded)) return [];
  return recorded.map((entry: unknown) => String((entry as { name?: unknown } | null)?.name ?? "")).filter(Boolean);
}

/** Where a table comes from. */
export function originLine(table: OriginTable, { own = true, inputs, tools }: {
  own?: boolean;
  inputs?: readonly ResolvedInput[] | null;
  tools?: readonly { id: string; label: string }[] | null;
} = {}): string {
  const facts = table.sourceParams ?? {};
  const text = (key: string) => (typeof facts[key] === "string" && facts[key] ? facts[key] : null);
  switch (table.source) {
    case "url":
      return `Imported from ${text("url") ?? "a link"}`;
    case "overture":
      return ["Overture", text("theme")].filter(Boolean).join(" ") + (text("release") ? ` · release ${text("release")}` : "");
    case "osm":
      if (Array.isArray(facts.selectors)) return `OpenStreetMap: ${facts.selectors.map(String).join(", ")}`;
      return own ? "OpenStreetMap, with your own query" : "OpenStreetMap, with a custom query";
    case "postgis": {
      const copied = copiedFrom(table);
      return copied ? `Copied from ${copied.relation} in "${copied.connectionName}"` : "Copied from a PostGIS database";
    }
    case "operation": {
      const names = inputNames(table, inputs);
      const made = `Made by ${toolName(text("operation") ?? "", tools)}`;
      return names.length > 0 ? `${made} from ${names.join(", ")}` : made;
    }
    case "sketch":
      return text("mapName") ? `Drawn on "${text("mapName")}"` : "Drawn on a map";
    case "template":
      return templateSentence(table.sourceParams);
    default:
      return `Uploaded as ${table.sourceFilename ?? "a file"}`;
  }
}

/** The database table one's own copy was made from; null for somebody else's,
 * which tells neither it nor the connection. */
export function copiedFrom(table: Pick<DataTable, "source" | "sourceParams">): { relation: string; connectionId: string; connectionName: string } | null {
  const { schema, table: relation, connectionId, connectionName } = table.sourceParams ?? {};
  if (table.source !== "postgis" || typeof schema !== "string" || typeof relation !== "string") return null;
  return { relation: `${schema}.${relation}`, connectionId: String(connectionId ?? ""), connectionName: String(connectionName ?? "?") };
}

/** The columns that a refresh brought as text though they held numbers or
 * dates, a sentence each: the next right file makes them that again. */
export function asTextLines(table: Pick<DataTable, "sourceParams">, own: boolean): string[] {
  const columns = csvRecord(table.sourceParams)?.asText ?? [];
  const lines = columns.slice(0, MOST_COLUMNS).map(({ column, value, dates }) => `The column “${column}” came as text this time, because ${
    value !== null ? `“${value}” is not a ${dates ? "date" : "number"} like the others`
      : dates ? "nothing in it says which number of its dates is the day" : "its commas can stand before decimals or before thousands"}.`);
  if (columns.length > MOST_COLUMNS) {
    const more = columns.length - MOST_COLUMNS;
    lines.push(`${more} more ${more === 1 ? "column" : "columns"} came as text too.`);
  }
  if (own && lines.length) lines[lines.length - 1] += " Correct the file at its link, then refresh again.";
  return lines;
}
const MOST_COLUMNS = 3;

/** How a table stands to its origin. */
export interface OriginState {
  kind: "current" | "stale" | "failed" | "running" | "broken" | "unkept" | "together";
  text: string;
  /** The engine's words for what failed. */
  detail?: string | null;
  /** The run that would replace it, where the reader can start it. */
  rerun: { recipeId: string; stepId: string } | null;
}

/** The step that keeps a table, and its last run while that still goes. */
export function keepingStep(recipes: RecipeSummary[] | null, tableId: string) {
  if (recipes === null) return null;
  const ref = stepsByOutput(recipes).get(tableId);
  const recipe = ref && recipes.find((r) => r.id === ref.recipeId);
  const step = recipe?.steps.find((s) => s.id === ref?.stepId);
  if (!recipe || !step) return null;
  const last = step.latestAttempt;
  return { recipe, step, runningJobId: last && (last.state === "queued" || last.state === "running") ? last.id : null };
}

const quoted = (names: string[]) => names.map((name) => `“${name}”`).join(", ");

/** The second line, or none: nothing is said while the workflows are not
 * read, and nothing of a result whose workflow the reader cannot open. */
export function originState(table: Pick<DataTable, "id" | "source" | "sourceParams"> & { refreshedWith?: number }, { own, recipes, running = false, failure = null, tools }: {
  own: boolean;
  /** Null while they are read, or when they could not be. */
  recipes: RecipeSummary[] | null;
  /** A run was started on this page and is not done. */
  running?: boolean;
  /** Why a run started on this page did not replace the table. */
  failure?: Said | null;
  tools?: readonly { id: string; label: string }[] | null;
}): OriginState | null {
  if (table.source === "osm") {
    if (!own || !table.refreshedWith) return null;
    const others = table.refreshedWith === 1 ? "other table" : "other tables";
    return { kind: "together", text: `Refreshed together with the ${others} of this import.`, rerun: null };
  }
  if (recipes === null) return null;
  const kept = keepingStep(recipes, table.id);
  if (!kept) {
    if (!own || table.source !== "operation") return null;
    const tool = toolName(String(table.sourceParams?.operation ?? ""), tools);
    return { kind: "unkept", text: `This table can’t be refreshed. To update it, run ${tool} again under a new name.`, rerun: null };
  }
  const { recipe, step } = kept;
  const rerun = own ? { recipeId: recipe.id, stepId: step.id } : null;
  if (running || kept.runningJobId) return { kind: "running", text: "Running…", rerun: null };
  const missing = step.missingInputs as { tableName: string }[];
  if (step.condition === "broken" || missing.length > 0) {
    // What is out of the reader's own reach may be there for the owner.
    if (!own) return null;
    const what = missing.length === 0 ? "an input is" : `${quoted(missing.map((m) => m.tableName))} ${missing.length === 1 ? "is" : "are"}`;
    return { kind: "broken", text: `It can’t be re-run: ${what} not available.`, rerun: null };
  }
  const last = step.latestAttempt;
  if (failure) return { kind: "failed", text: failure.message, detail: failure.detail, rerun };
  if (last?.state === "failed" && last.error) {
    const { message, detail } = saidOf(last.error.message);
    return { kind: "failed", text: `The last run failed: ${message}`, detail, rerun };
  }
  if (step.condition === "stale") {
    const causes = (step.causes as { reason: string; tableName: string }[])
      .map((cause) => cause.reason === "settings_changed" ? "made with other settings" : `${cause.tableName} ${cause.reason === "upstream_stale" ? "is out of date" : "changed"}`);
    return { kind: "stale", text: causes.length > 0 ? `Out of date: ${causes.join(", ")}` : "Out of date", rerun };
  }
  return { kind: "current", text: "Up to date", rerun };
}
