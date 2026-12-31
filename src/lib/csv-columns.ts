/**
 * What a dataset remembers of the reading of its CSV, beside the link it came
 * from. A refresh reads the new file the same way: a column of numbers with a
 * decimal comma is tried as one again, also after a file in which it was not,
 * and a column that was text from the start stays text.
 */
export interface CsvRecord {
  /** The columns read as numbers with a decimal comma. */
  commaNumbers: string[];
  /** Those read so though no value of theirs settles it, as where each is
   * like `1,234`: the dataset is from before there was a record, and has
   * decimals there. One value that settles it makes it one of the others. */
  unsettled: string[];
  /** Those that were text when they came first. */
  texts: string[];
  /** What stands first in a column of dates, between slashes, dashes or
   * spaces: a file with short years need not say it again. */
  dates: Record<string, DateReading>;
  /** Those that held numbers or dates before and are text in the last file. */
  asText: AsText[];
}
/** A column that is text for this time, and the value that is no number or no
 * date like the others; null where every one is, and they can be read in two
 * ways. */
export interface AsText {
  column: string;
  value: string | null;
  /** The column held dates; without it, numbers. */
  dates?: true;
}

/** Which number of a date stands first. */
export type DateReading = "day" | "month" | "year";
const isReading = (value: unknown): value is DateReading => value === "day" || value === "month" || value === "year";

/** Its name in the parameters of a dataset's import. */
export const CSV_RECORD = "csvColumns";

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one) => typeof one === "string") : []);

/** The record of a dataset, where it has one. */
export function csvRecord(sourceParams: Record<string, unknown> | null | undefined): CsvRecord | null {
  const kept = sourceParams?.[CSV_RECORD] as Partial<CsvRecord> | null | undefined;
  if (typeof kept !== "object" || kept === null) return null;
  return {
    commaNumbers: strings(kept.commaNumbers),
    unsettled: strings(kept.unsettled),
    texts: strings(kept.texts),
    dates: Object.fromEntries(Object.entries(kept.dates ?? {}).filter((one): one is [string, DateReading] => isReading(one[1]))),
    asText: (Array.isArray(kept.asText) ? kept.asText : []).filter((one) => typeof one?.column === "string"),
  };
}
