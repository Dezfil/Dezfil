import type { OperationDef } from "./catalog";

/**
 * How a setting is spoken of inside a sentence.
 *
 * The name above a control and the names of its choices are the catalog's own
 * (`label`, `optionLabels`), served to every reader. "Match this column" is a
 * phrase though, and "Choose a match this column" is no sentence, so a
 * sentence takes one of the whole forms kept here. A test holds that every
 * setting a tool cannot do without has them, and every one with a shown name.
 *
 * Pure, and read by the form, the workflow canvas and the server's refusals,
 * so that all three ask for the same thing in the same words.
 */
export interface SettingForms {
  /** After "Choose", with its article where it takes one. */
  choose: string;
  /** The setting as the thing a sentence is about. */
  named: string;
  /** Whether that is said of several. */
  several?: true;
}

const FIRST_COLUMN = { choose: "a column of the first table", named: "the column of the first table" };
const SECOND_COLUMN = { choose: "a column of the second table", named: "the column of the second table" };
const COLUMNS_OVER = { choose: "the columns to bring over", named: "the columns to bring over", several: true as const };

const DISTANCE = { choose: "a distance", named: "the distance" };
const RESOLUTION = { choose: "a resolution", named: "the resolution" };

const FORMS = new Map<string, SettingForms>([
  ["join_by_key.left_key", FIRST_COLUMN],
  ["join_by_key.right_key", SECOND_COLUMN],
  ["join_by_key.carry", COLUMNS_OVER],
  ["nearest_join.carry", COLUMNS_OVER],
  ["spatial_join.predicate", { choose: "how they match", named: "how they match" }],
  ["spatial_join.carry", { choose: "what to bring over", named: "what to bring over" }],
  ["sql_step.sql", { choose: "a query", named: "the query" }],
  ["buffer.distance", DISTANCE],
  ["measure_columns.measures", { choose: "what to measure", named: "what to measure" }],
  ["filter_by_location.relation", { choose: "how they match", named: "how they match" }],
  ["filter_by_location.negate", { choose: "what to keep", named: "the choice of what to keep" }],
  ["filter_by_location.distance", DISTANCE],
  ["union.left", { choose: "the first table", named: "the first table" }],
  ["union.right", { choose: "the second table", named: "the second table" }],
  ["group_summarize.aggregates", { choose: "what to calculate", named: "what to calculate" }],
  ["simplify.tolerance", { choose: "a tolerance", named: "the tolerance" }],
  ["filter_rows.field", { choose: "a column", named: "the column" }],
  ["filter_rows.comparison", { choose: "how to compare", named: "how to compare" }],
  ["filter_rows.value", { choose: "a value", named: "the value to compare with" }],
  ["h3_cell.resolution", RESOLUTION],
  ["hotspot.resolution", RESOLUTION],
  ["hotspot.value", { choose: "what a cell counts", named: "what a cell counts" }],
  ["hotspot.neighbours", { choose: "a number of neighbours", named: "the number of neighbours" }],
  ["hotspot.field", { choose: "the column to add up", named: "the column to add up" }],
  ["cluster_by_distance.distance", DISTANCE],
  ["geocode_addresses.input", { choose: "a table of addresses", named: "the table of addresses" }],
  ["geocode_addresses.column", { choose: "the column with the addresses", named: "the column with the addresses" }],
  ["isochrone.travel_mode", { choose: "a way to travel", named: "the way to travel" }],
  ["isochrone.bands", { choose: "the travel times", named: "the travel times", several: true }],
]);

export function formsOf(operationId: string, parameter: string): SettingForms | undefined {
  return FORMS.get(`${operationId}.${parameter}`);
}

/** A form at the head of its sentence. */
export const headed = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** What a calculation still lacks, whichever tool asks for a list of them. */
export const COLUMN_FOR_EACH = "a column for each calculation";

/** An API name as words. */
const spelled = (name: string) => name.replace(/_/g, " ");

/** What stands after "Choose" for a setting or an input that a tool lacks. An
 * input's name on the form is a phrase already ("Features to buffer"). */
export function askedFor(operation: Pick<OperationDef, "id" | "inputs">, name: string): string {
  const input = operation.inputs.find((one) => one.name === name);
  return formsOf(operation.id, name)?.choose ?? input?.label.toLowerCase() ?? `a ${spelled(name)}`;
}

/** The setting as the thing a sentence is about. */
export const spokenOf = (operation: Pick<OperationDef, "id">, name: string): string => formsOf(operation.id, name)?.named ?? `the ${spelled(name)}`;

/** What to do about a setting that a tool cannot run without. */
export const missingSetting = (operation: Pick<OperationDef, "id" | "inputs">, name: string): string =>
  name === "name" ? "The result needs a name." : `Choose ${askedFor(operation, name)}.`;
