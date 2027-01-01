/**
 * A day in words: "28 Dec 2026". The one place that knows the form, for a
 * moment in the reader's time zone, a time in a layer's data and a date that
 * names no time at all. The month's names are fixed, because browsers do not
 * agree on a short one ("Sep" and "Sept").
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const FULL_MONTHS = [
  "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december",
];

/** The month is counted from 0, as Date counts it. */
export function dayInWords(year: number, month: number, day: number): string {
  return `${day} ${MONTHS[month]} ${year}`;
}

/** A date as it is written down, which stays that day in every time zone:
 * "2026-12-28" is "28 Dec 2026", "2026-12" is "Dec 2026" and a year stays.
 * Anything else is given back as it is. */
export function writtenDate(value: string): string {
  const parts = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(value);
  if (!parts) return value;
  const [, year, month, day] = parts;
  if (!month) return year;
  const name = MONTHS[Number(month) - 1];
  if (!name) return value;
  return day ? dayInWords(Number(year), Number(month) - 1, Number(day)) : `${name} ${year}`;
}

/** The other way round: the day "15 Jun 2025" names, as "2025-06-15", or null
 * where the text names no day there is. The month's full name counts too. */
export function dayFromWords(text: string): string | null {
  const parts = /^(\d{1,2})\s+([a-z]{3,9})\.?\s+(\d{4})$/i.exec(text.trim());
  if (!parts) return null;
  const name = parts[2].toLowerCase();
  const month = FULL_MONTHS.findIndex((full) => full === name || full.slice(0, 3) === name);
  if (month < 0) return null;
  return existingDay(parts[3], month + 1, parts[1]);
}

/** The day that three numbers name, as "31.12.25" or "31/12/25", or null where
 * they can be read in more than one way: a wrong day looks like a right one.
 * One value says of itself what a column of an imported file says with all of
 * its values together (ingest/short-dates.ts), and is read by the same rules:
 * between points the day comes first, between slashes, dashes or spaces the
 * numbers have to say it. */
export function dayFromNumbers(text: string): string | null {
  const parts = /^(\d{1,2}|\d{4})([./ -])(\d{1,2})\2(\d{1,2}|\d{4})$/.exec(text.trim());
  if (!parts) return null;
  const [, first, between, second, last] = parts;
  // No day is larger than 31 and none is 0.
  const isYear = (number: string) => number.length === 4 || number === "00" || Number(number) > 31;
  if (isYear(first)) return last.length > 2 ? null : existingDay(wholeYear(first), second, last);
  if (last.length < 2) return null;
  if (Number(second) > 12) return existingDay(wholeYear(last), first, second);
  const dayFirst = between === "." || (between === "/" || last.length === 4 ? Number(first) > 12 : isYear(last));
  return dayFirst ? existingDay(wholeYear(last), second, first) : null;
}

/** The first short year of the century before: 49 is 2049, and 50 is 1950. The
 * engine has 2068 for 68, where a birthday or the year of a building stands. */
export const FIRST_OF_LAST_CENTURY = 50;
const wholeYear = (year: string) => (year.length === 4 ? year : String(Number(year) + (Number(year) < FIRST_OF_LAST_CENTURY ? 2000 : 1900)));

/** A day in ISO form, or null where its month has none such. */
function existingDay(year: string, month: string | number, date: string): string | null {
  const day = `${year}-${String(month).padStart(2, "0")}-${date.padStart(2, "0")}`;
  const read = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(read.getTime()) && read.toISOString().startsWith(day) ? day : null;
}
