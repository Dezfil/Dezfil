/**
 * The one way the app writes a time, whatever language the browser speaks:
 * "28 Dec 2026", "28 Dec 2026, 16:49", "16:49", "3 min ago". Built from
 * parts, because browsers do not agree on a month's short name either
 * ("Sep" and "Sept"). Everything is in the reader's own time zone. A time
 * that cannot be read is written as nothing.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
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
  return date ? `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}` : "";
}

/** "16:49", on the 24-hour clock. */
export function formatClock(moment: Moment): string {
  const date = read(moment);
  return date ? `${two(date.getHours())}:${two(date.getMinutes())}` : "";
}

/** "16:49:01", for a log, where entries stand seconds apart. */
export function formatClockSeconds(moment: Moment): string {
  const date = read(moment);
  return date ? `${formatClock(moment)}:${two(date.getSeconds())}` : "";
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

/** How long ago: "just now", "3 min ago", "2 h ago", "yesterday",
 * "3 d ago", and from a week on the day itself. */
export function formatRelativeTime(moment: Moment, now = Date.now()): string {
  const date = read(moment);
  if (!date) return "";
  const passed = Math.max(0, now - date.getTime());
  if (passed < MINUTE) return "just now";
  if (passed < HOUR) return `${Math.floor(passed / MINUTE)} min ago`;
  if (passed < DAY) return `${Math.floor(passed / HOUR)} h ago`;
  const days = Math.floor(passed / DAY);
  if (days < 7) return days === 1 ? "yesterday" : `${days} d ago`;
  return formatDay(moment);
}
