import type { OperationDef, OperationParameter } from "@/lib/operations/catalog";
import { optionTitle, parameterRelevant, parameterTitle } from "../builder/drawer/operation-form";
import type { WorkflowStep } from "../workflow-model";
import { effectiveParameters } from "./graph";
import { showValue } from "./node-panel-model";

/**
 * A step's inputs and settings as facts, for whoever reads the canvas and
 * cannot edit it: what the form would show, in the form's own words, as
 * names and values. They are the settings the next run would use: one that
 * was never written stands with the default the run gives it. One that has
 * neither, or is no part of the question the others ask, is left out.
 */

export interface Fact {
  key: string;
  name: string;
  value: string;
  /** Written the way SQL writes it: a dataset, a column. */
  sql: boolean;
}

const UNIT: Record<NonNullable<OperationParameter["unit"]>, string> = { metres: "m", minutes: "min" };
const NAMES_COLUMNS: readonly OperationParameter["type"][] = ["field", "column_list", "field_list"];

const isSet = (value: unknown) => value !== undefined && value !== null && value !== "" && !(Array.isArray(value) && value.length === 0);

function wordsOf(parameter: OperationParameter, value: unknown): string {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  const words = typeof value === "string" ? optionTitle(parameter, value) : showValue(value);
  return parameter.unit ? `${words} ${UNIT[parameter.unit]}` : words;
}

/** What the step was given, and the declared default for what it was not. */
function withDefaults(given: Record<string, unknown>, operation: OperationDef | null): Record<string, unknown> {
  const unwritten = (operation?.parameters ?? []).filter((parameter) => parameter.default !== undefined && !isSet(given[parameter.name]));
  return { ...given, ...Object.fromEntries(unwritten.map((parameter) => [parameter.name, parameter.default])) };
}

export function stepFacts(step: WorkflowStep, operation: OperationDef | null): { inputs: Fact[]; settings: Fact[]; query: string | null } {
  const held = withDefaults(effectiveParameters(step), operation);
  const inputs = (operation?.inputs ?? [])
    .filter((input) => isSet(held[input.name]))
    .map((input) => ({ key: input.name, name: input.label, value: String(held[input.name]), sql: true }));
  const settings = (operation?.parameters ?? [])
    // The dataset's name is the output's to say, a query is text of its own.
    .filter((parameter) => parameter.name !== "name" && parameter.name !== "sql")
    .filter((parameter) => isSet(held[parameter.name]) && parameterRelevant(parameter, held))
    .map((parameter) => ({
      key: parameter.name,
      name: parameterTitle(parameter),
      value: wordsOf(parameter, held[parameter.name]),
      sql: NAMES_COLUMNS.includes(parameter.type),
    }));
  return { inputs, settings, query: typeof held.sql === "string" && held.sql.trim() !== "" ? held.sql : null };
}
