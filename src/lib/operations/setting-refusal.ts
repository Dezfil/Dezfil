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

/** The entries of a setting that is a list, asked for where there are none. */
export function listOf(operation: Pick<OperationDef, "id" | "inputs">, parameter: string, value: unknown): unknown[] {
  if (noList(value)) required(operation, parameter);
  if (!Array.isArray(value)) refuseSetting(parameter, `${headed(spokenOf(operation, parameter))} must be a list.`);
  return value;
}
