import type { ApiError } from "@/lib/api/errors";
import { isRefusal } from "@/lib/query/bounded";
import { findOperation, type OperationDef, type OperationParameter } from "./catalog";
import { boundedInteger } from "./compile-statistics";
import { bandsOf, modeOf } from "./compile-isochrone";
import { carriedFields, metres, required, str } from "./compile-support";
import { parseMeasures } from "./metric-verbs";
import { formsOf } from "./parameter-words";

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

const given = (value: unknown) => value !== undefined && value !== null && value !== "" && !(Array.isArray(value) && value.length === 0);

function checkSettings(operation: OperationDef, params: Record<string, unknown>): void {
  const { label } = operation;
  for (const input of operation.inputs) if (input.required && !str(params, input.name)) required(label, input.name);
  for (const parameter of operation.parameters) {
    const { name } = parameter;
    if (parameter.relevantWhen && !parameter.relevantWhen.oneOf.includes(chosen(operation, params, parameter.relevantWhen.parameter))) continue;
    const needed = (parameter.required && parameter.default === undefined) ||
      (parameter.requiredWhen !== undefined && chosen(operation, params, parameter.requiredWhen.parameter) === parameter.requiredWhen.equals);
    if (needed && !given(params[name])) {
      const words = formsOf(operation.id, name)?.choose;
      required(label, name, words?.startsWith("a ") ? words : undefined);
    }
    if (given(params[name])) checkValue(operation, parameter, params);
  }
}

/** A choice as the run would read it: the declared default where none is given. */
function chosen(operation: OperationDef, params: Record<string, unknown>, name: string): string {
  const value = params[name] ?? operation.parameters.find((parameter) => parameter.name === name)?.default;
  return value === undefined ? "" : String(value);
}

/** One given value, by the reader the operation's own admission uses. */
function checkValue(operation: OperationDef, { name, type, unit, min, max }: OperationParameter, params: Record<string, unknown>): void {
  if (unit === "metres") metres(params, name, operation.label, true);
  else if (type === "number" && min !== undefined && max !== undefined) boundedInteger(params, name, operation.label, min, max, null);
  else if (type === "number_list") bandsOf(params, operation.label);
  else if (type === "field_list" && name === "carry") carriedFields(params[name]);
  else if (name === "measures") parseMeasures(params[name]);
  else if (name === "travel_mode") modeOf(operation, params, operation.label);
}
