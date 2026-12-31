import { dayFromNumbers, dayFromWords, writtenDate } from "./calendar-day";
import { isTimeBound } from "./viz";

/**
 * One end of a time filter, as people read and type it. It is stored in ISO
 * form ("2025-06-15T08:30:00") and written like every other date in the app
 * ("15 Jun 2025, 08:30"). Both forms can be typed, and a day in numbers alone
 * where it can be read in one way only.
 *
 * A day alone means the whole day at either end: the start is its first
 * moment, and the end is stored as its last. A stored end at midnight is that
 * midnight, and its words say so. Only a column of pure days has nothing after
 * it, so there an end at midnight reads as the day.
 */

/** The time of day a day ends at, as fine as the engine keeps a time. */
const LAST_MOMENT = "T23:59:59.999999";
const DAYS_END = /[T ]23:59:59\.999\d*$/, MIDNIGHT = /^00:00(:00)?$/;
const holdsDaysOnly = (columnType: string | undefined) => columnType === "DATE";

/** A stored bound in words, as exact as it is: seconds only where it has some,
 * no time of day at midnight. A bound the words cannot name stays as stored. */
export function boundInWords(bound: string): string {
  const [day, time = ""] = bound.split(/[T ]/);
  const clock = /^\d{2}:\d{2}:00$/.test(time) ? time.slice(0, 5) : time;
  const words = clock && clock !== "00:00" ? `${writtenDate(day)}, ${clock}` : writtenDate(day);
  return boundFromWords(words) === null ? bound : words;
}

/** The bound a text names, in ISO form, or null where it names no time. */
export function boundFromWords(text: string): string | null {
  const typed = text.trim();
  if (isTimeBound(typed)) return isMoment(typed) ? typed : null;
  const parts = /^(.+?\d{2})(?:(?:,\s*|\s+)(\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?))?$/.exec(typed);
  const day = parts && (dayFromWords(parts[1]) ?? dayFromNumbers(parts[1]));
  if (!day) return null;
  const bound = parts[2] ? `${day}T${parts[2]}` : day;
  return isMoment(bound) ? bound : null;
}

/** A stored end in words. The type of its column, where it is known, tells a
 * midnight that closes a day of a pure date from one that leaves its day out. */
export function endInWords(bound: string, columnType?: string): string {
  const [day, time = "00:00"] = bound.split(/[T ]/);
  if (DAYS_END.test(bound)) return boundInWords(day);
  const words = boundInWords(bound);
  const cutsOff = columnType !== undefined && !holdsDaysOnly(columnType) && MIDNIGHT.test(time) && words !== bound;
  return cutsOff ? `${words}, 00:00` : words;
}

/** Whether only the type of its column tells how a stored end reads. */
export const readsByColumn = (bound: string | null): boolean =>
  bound !== null && MIDNIGHT.test(bound.split(/[T ]/)[1] ?? "00:00");

/** The end a text names: a day alone is all of it. */
export function endFromWords(text: string, columnType?: string): string | null {
  const bound = boundFromWords(text);
  return bound?.length === 10 && !holdsDaysOnly(columnType) ? `${bound}${LAST_MOMENT}` : bound;
}

/** Whether a bound names a moment there is: no 31 February, no hour 25. The
 * end of a day can be written as its hour 24. */
export function isMoment(bound: string): boolean {
  const [day, time = "00:00"] = bound.split(/[T ]/);
  // Read as a date, a day that its month has not rolls on into the next one.
  const midnight = new Date(`${day}T00:00Z`);
  return Number.isFinite(new Date(`${day}T${time}Z`).getTime()) && midnight.toISOString().startsWith(day);
}
