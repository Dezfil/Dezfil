import type { ApiError } from "@/lib/api/errors";
import { isRefusal } from "@/lib/query/bounded";
import { findOperation, type OperationDef, type OperationParameter, type ParameterType } from "./catalog";
import { boundedInteger } from "./compile-statistics";
import { bandsOf, modeOf } from "./compile-isochrone";
import { carriedFields, columnNamed, metres, required, str } from "./compile-support";
import { parseMeasures } from "./metric-verbs";
import { formsOf } from "./parameter-words";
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
  const { label } = operation;
  for (const input of operation.inputs) if (input.required && !str(params, input.name)) required(label, input.name);
  for (const parameter of operation.parameters) checkValue(operation, parameter, params);
}

/** A choice as the run would read it: the declared default where none is given. */
function chosen(operation: OperationDef, params: Record<string, unknown>, name: string): string {
  return str(params, name) || String(operation.parameters.find((parameter) => parameter.name === name)?.default ?? "");
}

/** Whether the run finds a value there: a list with something in it, or a text
 * that is not empty. Columns, numbers and what a filter compares with have
 * readers of their own, which know what is none. */
const given = (type: ParameterType, value: unknown) =>
  type === "field" ? columnNamed(value) !== "" : type.endsWith("_list") ? Array.isArray(value) && value.length > 0 : type === "boolean" || (typeof value === "string" && value !== "");

/** One value, by the reader the operation's own admission uses. */
function checkValue(operation: OperationDef, parameter: OperationParameter, params: Record<string, unknown>): void {
  const { label } = operation, { name, type, unit, min, max } = parameter;
  const needed = (parameter.required && parameter.default === undefined) ||
    (parameter.requiredWhen !== undefined && chosen(operation, params, parameter.requiredWhen.parameter) === parameter.requiredWhen.equals);
  // The run reads a length also where the question has no use for it.
  if (type === "number" && unit === "metres") return void metres(params, name, label, needed);
  if (parameter.relevantWhen && !parameter.relevantWhen.oneOf.includes(chosen(operation, params, parameter.relevantWhen.parameter))) return;
  if (type === "number" && min !== undefined && max !== undefined) {
    return void boundedInteger(params, name, label, min, max, parameter.required ? null : Number(parameter.default));
  }
  if (type === "number_list") return void bandsOf(params, label);
  if (operation.id === "filter_rows" && name === "value") return void comparedValue(chosen(operation, params, "comparison") as Comparison, params.value);
  if (!given(type, params[name])) {
    if (!needed) return;
    const words = formsOf(operation.id, name)?.choose;
    required(label, name, words?.startsWith("a ") ? words : undefined);
  }
  if (type === "field_list" && name === "carry") carriedFields(params[name]);
  else if (name === "measures") parseMeasures(params[name]);
  else if (name === "travel_mode") modeOf(operation, params, label);
}
