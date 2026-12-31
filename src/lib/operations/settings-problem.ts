import type { ApiError } from "@/lib/api/errors";
import { isRefusal } from "@/lib/query/bounded";
import { findOperation, type OperationDef, type OperationParameter, type ParameterType } from "./catalog";
import { boundedInteger } from "./compile-statistics";
import { bandsOf } from "./compile-isochrone";
import { carriedFields, listOf, metres, noList, oneChoice, oneColumn, oneTable, required, str } from "./compile-support";
import { parseMeasures } from "./metric-verbs";
import { comparedValue, type Comparison } from "./table-verbs";

/**
 * What is wrong with a step's settings, told from the settings alone.
 *
 * For a step whose input is still to be made by the run that would carry it:
 * there is no table to check it against yet, and a missing distance is wrong
 * all the same. It refuses only what the run would refuse too, and says
 * nothing about columns, geometry or anything else that waits for the data;
 * the step's own admission checks those once its input is there.
 */
export function settingsProblem(operationId: string, params: Record<string, unknown>): ApiError | null {
  try {
    checkSettings(findOperation(operationId), params);
    return null;
  } catch (error) {
    if (isRefusal(error)) return error;
    throw error;
  }
}

function checkSettings(operation: OperationDef, params: Record<string, unknown>): void {
  for (const input of operation.inputs) if (input.required) oneTable(operation, input.name, params[input.name]);
  for (const parameter of operation.parameters) checkValue(operation, parameter, params);
}

/** A choice as the run would read it: the declared default where none is
 * given. One that is none is refused by its own check. */
function chosen(operation: OperationDef, params: Record<string, unknown>, name: string): string {
  return str(params, name) || String(operation.parameters.find((parameter) => parameter.name === name)?.default ?? "");
}

/** Whether there is a value to read: for a list anything but none, so that a
 * value of the wrong kind is told from a missing one, and a text that is not
 * empty. Columns, numbers and what a filter compares with have
 * readers of their own, which know what is none. */
const given = (type: ParameterType, value: unknown) =>
  type.endsWith("_list") ? !noList(value) : type === "boolean" || (typeof value === "string" && value !== "");

/** One value, by the reader the operation's own admission uses. */
function checkValue(operation: OperationDef, parameter: OperationParameter, params: Record<string, unknown>): void {
  const { name, type, unit, min, max } = parameter;
  const needed = (parameter.required && parameter.default === undefined) ||
    (parameter.requiredWhen !== undefined && chosen(operation, params, parameter.requiredWhen.parameter) === parameter.requiredWhen.equals);
  // The run reads a length also where the question has no use for it.
  if (type === "number" && unit === "metres") return void metres(params, name, operation, needed);
  if (parameter.relevantWhen && !parameter.relevantWhen.oneOf.includes(chosen(operation, params, parameter.relevantWhen.parameter))) return;
  if (type === "number" && min !== undefined && max !== undefined) {
    return void boundedInteger(params, name, operation, min, max, parameter.required ? null : Number(parameter.default));
  }
  if (type === "number_list") return void bandsOf(params, operation);
  if (operation.id === "filter_rows" && name === "value") return void comparedValue(operation, chosen(operation, params, "comparison") as Comparison, params.value);
  if (type === "field") return void ((needed || !noList(params[name])) && oneColumn(operation, name, params[name]));
  if (type === "enum") return void oneChoice(operation, name, params[name]);
  if (!given(type, params[name])) {
    if (!needed) return;
    required(operation, name);
  }
  if (type === "field_list" && name === "carry") carriedFields(params[name]);
  else if (name === "aggregates") listOf(operation, name, params[name]);
  else if (name === "measures") parseMeasures(operation, params[name]);
}
