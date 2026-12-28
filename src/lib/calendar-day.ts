/**
 * A day in words: "28 Dec 2026". The one place that knows the form, for a
 * moment in the reader's time zone, a time in a layer's data and a date that
 * names no time at all. The month's names are fixed, because browsers do not
 * agree on a short one ("Sep" and "Sept").
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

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
