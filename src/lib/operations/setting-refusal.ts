import { ApiError } from "@/lib/api/errors";
import type { OperationDef } from "./catalog";
import { headed, missingSetting, spokenOf } from "./parameter-words";

/**
 * How the server refuses a setting: the sentence for whoever filled the form,
 * and the setting's API name beside it for a program, which looks for it in a
 * field of the answer and not in the sentence.
 */
export function refuseSetting(parameter: string, sentence: string): never {
  throw new ApiError("invalid_request", sentence, 400, { parameter });
}

/** Said wherever a result would take the name of a table that is there. */
export const takenName = (name: string) => `A table named "${name}" already exists. Choose another name.`;

/** A setting or an input that is not there, asked for as the form asks. */
export function required(operation: Pick<OperationDef, "id" | "inputs">, parameter: string): never {
  refuseSetting(parameter, missingSetting(operation, parameter));
}

/** Whether a setting that is a list holds none: it was left out, or nothing
 * was chosen in it. Any other value that is no list is a wrong one. */
export const noList = (value: unknown): boolean =>
  value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);

/** The table that an input names: asked for where there is none, and anything
 * but a name is told what it should be. */
export function oneTable(operation: Pick<OperationDef, "id" | "inputs">, parameter: string, value: unknown): string {
  if (noList(value)) required(operation, parameter);
  if (typeof value !== "string") refuseSetting(parameter, "Choose one table, by its name.");
  return value;
}

/** The one column a setting names, by itself or as a list of one. Every tool
 * reads its single column here, and so does the check of a step whose input is
 * still to be made. */
export function oneColumn(operation: Pick<OperationDef, "id" | "inputs">, parameter: string, value: unknown): string {
  const named: unknown = Array.isArray(value) && value.length === 1 ? value[0] : value;
  if (noList(named)) required(operation, parameter);
  if (typeof named !== "string") refuseSetting(parameter, "Choose one column, by its name.");
  return named;
}

/** The choice a setting holds, or its default where none was made. Anything
 * else, a number too, is told which choices there are. */
export function oneChoice(operation: Pick<OperationDef, "id" | "parameters">, parameter: string, value: unknown): string {
  const { options = [], default: usual } = operation.parameters.find(({ name }) => name === parameter)!;
  const chosen = noList(value) ? usual : value;
  if (typeof chosen !== "string" || !options.includes(chosen)) {
    refuseSetting(parameter, `${headed(spokenOf(operation, parameter))} must be one of these: ${options.join(", ")}.`);
  }
  return chosen;
}

/** The entries of a setting that is a list, asked for where there are none. */
export function listOf(operation: Pick<OperationDef, "id" | "inputs">, parameter: string, value: unknown): unknown[] {
  if (noList(value)) required(operation, parameter);
  if (!Array.isArray(value)) refuseSetting(parameter, `${headed(spokenOf(operation, parameter))} must be a list.`);
  return value;
}
