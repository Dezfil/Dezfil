/**
 * The one way the app writes a time, whatever language the browser speaks:
 * "28 Dec 2026", "28 Dec 2026, 16:49", "16:49", "3 min ago". Built from
 * parts, not by the browser. Everything is in the reader's own time zone; a
 * date that names no time is writtenDate's (calendar-day.ts). A time that
 * cannot be read is written as nothing.
 */

import { dayInWords } from "@/lib/calendar-day";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

type Moment = string | number;

const two = (n: number) => String(n).padStart(2, "0");

function read(moment: Moment): Date | null {
  const date = new Date(moment);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "28 Dec 2026". */
export function formatDay(moment: Moment): string {
  const date = read(moment);
  return date ? dayInWords(date.getFullYear(), date.getMonth(), date.getDate()) : "";
}

/** "16:49", on the 24-hour clock. */
export function formatClock(moment: Moment): string {
  const date = read(moment);
  return date ? `${two(date.getHours())}:${two(date.getMinutes())}` : "";
}


/** "28 Dec 2026, 16:49". */
export function formatExactTime(moment: Moment): string {
  return read(moment) ? `${formatDay(moment)}, ${formatClock(moment)}` : "";
}

/** The clock time from which something works again: the next full minute,
 * so nobody who comes back at the time they read is refused once more. */
export function formatClockFrom(moment: Moment): string {
  const date = read(moment);
  return date ? formatClock(Math.ceil(date.getTime() / MINUTE) * MINUTE) : "";
}

/** How many midnights lie between two moments, on the reader's calendar. A
 * day has 23 or 25 hours where the clocks change, so the days are counted. */
function daysApart(from: Date, to: Date): number {
  const day = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.round((day(to) - day(from)) / DAY);
}

/** For a log, where entries stand seconds apart: "16:49:01", and before it the
 * day where that is another one than today, "28 Dec 2026, 16:49:01". */
export function formatLogTime(moment: Moment, now = Date.now()): string {
  const date = read(moment);
  if (!date) return "";
  const clock = `${formatClock(moment)}:${two(date.getSeconds())}`;
  return daysApart(date, new Date(now)) === 0 ? clock : `${formatDay(moment)}, ${clock}`;
}

/** How long ago: "just now", "3 min ago", "2 h ago" within 24 hours, then by
 * the calendar "yesterday", "3 d ago", and from a week on the day itself. A
 * clock that runs behind the server's makes no future: that is now. */
export function formatRelativeTime(moment: Moment, now = Date.now()): string {
  const date = read(moment);
  if (!date) return "";
  const passed = Math.max(0, now - date.getTime());
  if (passed < MINUTE) return "just now";
  if (passed < HOUR) return `${Math.floor(passed / MINUTE)} min ago`;
  const days = daysApart(date, new Date(now));
  if (passed < DAY || days === 0) return `${Math.floor(passed / HOUR)} h ago`;
  if (days < 7) return days === 1 ? "yesterday" : `${days} d ago`;
  return formatDay(moment);
}
