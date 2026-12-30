/**
 * How a time difference reads wherever a value is shown: "1 day 2 hours".
 * The answers keep what the engine has, in two spellings. A query's row holds
 * its three parts, which do not turn into each other: a month has no fixed
 * number of days, and a day is not always 24 hours. A layer's answer and its
 * tiles hold the engine's text for them. Browser-safe.
 */
interface Interval { months: number; days: number; micros: bigint }

const amount = (count: number | bigint | string, unit: string) =>
  `${count} ${unit}${/^-?1$/.test(String(count)) ? "" : "s"}`;

/** Every part with its own sign, as the engine has them: the parts of one
 * time difference can point both ways. */
function words({ months, days, micros }: Interval): string {
  const sign = micros < 0n ? "-" : "", clock = micros < 0n ? -micros : micros;
  const second = 1_000_000n, minute = 60n * second, hour = 60n * minute;
  const fraction = String(clock % second).padStart(6, "0").replace(/0+$/, "");
  const seconds = `${(clock % minute) / second}${fraction && `.${fraction}`}`;
  const parts: [string, string][] = [
    [String(Math.trunc(months / 12)), "year"], [String(months % 12), "month"], [String(days), "day"],
    [`${sign}${clock / hour}`, "hour"], [`${sign}${(clock % hour) / minute}`, "minute"], [`${sign}${seconds}`, "second"],
  ];
  return parts.filter(([count]) => Number(count) !== 0).map(([count, unit]) => amount(count, unit)).join(" ") || "0 seconds";
}

/** A row's time difference in words; null for every other value. */
export function intervalWords(value: unknown): string | null {
  if (typeof value !== "object" || value === null || Object.keys(value).length !== 3) return null;
  const { months, days, micros } = value as Record<string, unknown>;
  if (!Number.isInteger(months) || !Number.isInteger(days) || typeof micros !== "string" || !/^-?\d+$/.test(micros)) return null;
  return words({ months: months as number, days: days as number, micros: BigInt(micros) });
}

const ENGINE_TEXT = /^(?:(-?\d+) years?)?(?:(?:^| )(-?\d+) months?)?(?:(?:^| )(-?\d+) days?)?(?:(?:^| )(-?)(\d{2,}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?)?$/;

/** The engine's text for a time difference in words. Only for a field that is
 * known to hold them: 02:00:00 is a time of day as well. */
export function readsIntervals(text: string): string {
  const read = text === "" ? null : ENGINE_TEXT.exec(text);
  if (!read) return text;
  const [, years = "0", months = "0", days = "0", sign, hours = "0", minutes = "0", seconds = "0", fraction = ""] = read;
  const clock = ((BigInt(hours) * 60n + BigInt(minutes)) * 60n + BigInt(seconds)) * 1_000_000n + BigInt(fraction.padEnd(6, "0"));
  return words({ months: Number(years) * 12 + Number(months), days: Number(days), micros: sign ? -clock : clock });
}

/** A cell's text: a time difference in words, anything else as it spells itself. */
export const cellText = (value: unknown): string => intervalWords(value) ?? String(value);

/** A list or a row as JSON, the time differences within it in words. */
export const jsonText = (value: unknown, indent?: number): string =>
  JSON.stringify(value, (_key, inner: unknown) => intervalWords(inner) ?? inner, indent);
