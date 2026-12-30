/**
 * How a setting is spoken of inside a sentence, for those whose API name says
 * little to a person.
 *
 * The name above a control and the names of its choices are the catalog's own
 * (`label`, `optionLabels`), served to every reader. "Match this column" is a
 * phrase though, and "Choose a match this column" is no sentence, so a
 * sentence takes one of the whole forms kept here. A test holds that every
 * setting with a shown name has them.
 *
 * Pure, and read by the form, the workflow canvas and the server's refusals.
 */
export interface SettingForms {
  /** After "Choose", with its article where it takes one. */
  choose: string;
  /** The setting as the thing a sentence is about. */
  named: string;
  /** Whether that is said of several. */
  several?: true;
}

const FIRST_COLUMN = { choose: "a column of the first dataset", named: "the column of the first dataset" };
const SECOND_COLUMN = { choose: "a column of the second dataset", named: "the column of the second dataset" };
const COLUMNS_OVER = { choose: "the columns to bring over", named: "the columns to bring over", several: true as const };

const FORMS = new Map<string, SettingForms>([
  ["join_by_key.left_key", FIRST_COLUMN],
  ["join_by_key.right_key", SECOND_COLUMN],
  ["join_by_key.carry", COLUMNS_OVER],
  ["nearest_join.carry", COLUMNS_OVER],
  ["spatial_join.predicate", { choose: "how they match", named: "how they match" }],
  ["spatial_join.carry", { choose: "what to bring over", named: "what to bring over" }],
]);

export function formsOf(operationId: string, parameter: string): SettingForms | undefined {
  return FORMS.get(`${operationId}.${parameter}`);
}

/** A form at the head of its sentence. */
export const headed = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** What a calculation still lacks, whichever tool asks for a list of them. */
export const COLUMN_FOR_EACH = "a column for each calculation";
