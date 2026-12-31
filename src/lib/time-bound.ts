import { dayFromWords, writtenDate } from "./calendar-day";
import { isTimeBound } from "./viz";

/**
 * One end of a time filter, as people read and type it. It is stored in ISO
 * form ("2025-06-15T08:30:00") and written like every other date in the app
 * ("15 Jun 2025, 08:30"). Both forms can be typed.
 */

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
  const parts = /^(.+?\d{4})(?:(?:,\s*|\s+)(\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?))?$/.exec(typed);
  const day = parts && dayFromWords(parts[1]);
  if (!day) return null;
  const bound = parts[2] ? `${day}T${parts[2]}` : day;
  return isMoment(bound) ? bound : null;
}

/** Whether a bound names a moment there is: no 31 February, no hour 25. The
 * end of a day can be written as its hour 24. */
export function isMoment(bound: string): boolean {
  const [day, time = "00:00"] = bound.split(/[T ]/);
  // Read as a date, a day that its month has not rolls on into the next one.
  const midnight = new Date(`${day}T00:00Z`);
  return Number.isFinite(new Date(`${day}T${time}Z`).getTime()) && midnight.toISOString().startsWith(day);
}
