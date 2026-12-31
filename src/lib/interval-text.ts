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

/** The words for a value with a time difference's three parts; null for every
 * other value. */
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

/** Names and values in quotes, in the engine's text of a type. */
const QUOTED = /"(?:[^"]|"")*"|'(?:[^']|'')*'/g;
const holdsIntervals = (type: string) => /\bINTERVAL\b/.test(type.replace(QUOTED, ""));

/** What stands between a type's brackets, cut at its own commas. */
function parts(within: string): string[] {
  const found = [""];
  let depth = 0;
  for (const [piece] of within.matchAll(new RegExp(`${QUOTED.source}|[^]`, "g"))) {
    depth += piece === "(" ? 1 : piece === ")" ? -1 : 0;
    if (piece === "," && depth === 0) found.push(""); else found[found.length - 1] += piece;
  }
  return found.map((part) => part.trim());
}

/** The type of each field of a row, by the field's name. */
const fieldTypes = (within: string) => new Map(parts(within).flatMap((part): [string, string][] => {
  const field = /^(?:"((?:[^"]|"")*)"|(\S+))\s+(.+)$/s.exec(part);
  return field ? [[field[1]?.replaceAll('""', '"') ?? field[2], field[3]]] : [];
}));

/**
 * A value with each time difference in it as words, a list, a row and a map
 * in their own shape. Where they are is for the column's type to say: a row
 * of somebody's own can have the same three parts. Only a value whose type
 * nobody names is read by its parts.
 */
export function intervalsInWords(value: unknown, type?: string): unknown {
  // Within a layer's answer it is the engine's text.
  if (typeof value === "string" && type === "INTERVAL") return readsIntervals(value);
  if (typeof value !== "object" || value === null || (type !== undefined && !holdsIntervals(type))) return value;
  const list = type === undefined ? null : /^(.*)\[\d*\]$/s.exec(type);
  if (type === undefined || type === "INTERVAL") {
    const words = intervalWords(value);
    if (words !== null) return words;
  }
  const [, kind, within = ""] = (!list && type && /^(STRUCT|MAP|UNION)\((.*)\)$/s.exec(type)) || [];
  if (Array.isArray(value)) {
    const [key, held] = kind === "MAP" ? parts(within) : [];
    const each = held === undefined ? list?.[1] : `STRUCT(key ${key}, value ${held})`;
    return value.map((item) => intervalsInWords(item, each));
  }
  // A map is a list of its entries in a query's row, and an object in a layer's answer.
  const heldByAll = kind === "MAP" ? parts(within)[1] : undefined;
  const fields = kind === undefined || kind === "MAP" ? new Map<string, string>() : fieldTypes(within);
  const typeOf = (name: string) => heldByAll ?? fields.get(kind === "UNION" && name === "value" ? String((value as { tag?: unknown }).tag) : name);
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, intervalsInWords(item, typeOf(name))]));
}

/** A cell's text by its column's type: a time difference in words, a list, a
 * row or a map as JSON, anything else as it spells itself. */
export function cellText(value: unknown, type?: string, indent?: number): string {
  const said = intervalsInWords(value, type?.trim());
  return typeof said === "object" && said !== null ? JSON.stringify(said, null, indent) : String(said);
}
