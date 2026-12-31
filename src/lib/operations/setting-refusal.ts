import { ApiError } from "@/lib/api/errors";
import type { OperationDef } from "./catalog";
import { missingSetting } from "./parameter-words";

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
