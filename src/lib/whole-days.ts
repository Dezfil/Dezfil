/**
 * A time window on a column of plain days. Its rows lie at midnights, so what
 * a window takes in are whole days: the first one, the last one and all that
 * lie between. A bound with a clock time names no day of its own there. It
 * comes from the API, or from a time before the window moved by days.
 */

export const DAY_MS = 86_400_000;

/** Whether a column holds days with no time of day. */
export const holdsDaysOnly = (columnType: string | undefined): boolean => columnType === "DATE";

const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00Z`) + DAY_MS).toISOString().slice(0, 10);

/** The first and the last day a stored window takes in, where its column holds
 * `days`. One that lies between two midnights takes in none and stays as it is. */
export function wholeDays<W extends { min: string | null; max: string | null }>(window: W, days: boolean): W {
  if (!days) return window;
  const parts = (bound: string) => [bound.slice(0, 10), bound.slice(11)];
  const from = (bound: string) => { const [day, time] = parts(bound); return /[1-9]/.test(time) ? nextDay(day) : day; };
  // The hour 24 is the next day's midnight.
  const to = (bound: string) => { const [day, time] = parts(bound); return time.startsWith("24") ? nextDay(day) : day; };
  const min = window.min === null ? null : from(window.min), max = window.max === null ? null : to(window.max);
  return min !== null && max !== null && min > max ? window : { ...window, min, max };
}

/** The days from one moment to another as they lie on a track, from the
 * midnight the first one begins at to the midnight the last one ends at. Where
 * no day fits in between it is the one that `from` lies in. */
export function daySpan([from, to]: [number, number]): [number, number] {
  const first = Math.ceil(from / DAY_MS) * DAY_MS, end = Math.floor(to / DAY_MS) * DAY_MS + DAY_MS;
  if (end > first) return [first, end];
  const day = Math.floor(from / DAY_MS) * DAY_MS;
  return [day, day + DAY_MS];
}

export const nearestMidnight = (ms: number): number => Math.round(ms / DAY_MS) * DAY_MS;
