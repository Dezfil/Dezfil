import { crsOfGeometryType, isCanonicalEquivalent } from "@/lib/crs";

/**
 * What kind of thing a column holds, for a person: the database's word for
 * its type in a plain one.
 *
 * Matched from the outside in. A list is a list whatever is in it, so
 * `STRUCT(a INTEGER)[]` is no structure and `ENUM('a', 'b')` no list, and a
 * type is only read by its name once nothing stands around it. A type that no
 * plain word fits keeps the database's: a guess would be wrong.
 */

const LIST = /\[\d*\]$/;
const NAMED: readonly [RegExp, string][] = [
  [/^(?:STRUCT|TUPLE|MAP)\s*\(/i, "Group of values"],
  [/^ENUM\s*\(/i, "Text"],
  [/^(?:VARCHAR|TEXT|STRING|CHAR|BPCHAR|UUID)$/i, "Text"],
  [/^(?:U?(?:TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT)|BIGNUM)$/i, "Whole number"],
  [/^(?:FLOAT|REAL|DOUBLE|(?:DECIMAL|NUMERIC)(?:\s*\(\s*\d+\s*,\s*\d+\s*\))?)$/i, "Decimal"],
  [/^BOOLEAN$/i, "Yes or no"],
  [/^DATE$/i, "Date"],
  [/^TIME(?:_NS|TZ| WITH TIME ZONE)?$/i, "Time"],
  [/^(?:DATETIME|TIMESTAMP(?:_S|_MS|_NS|TZ|TZ_NS| WITH TIME ZONE)?)$/i, "Date and time"],
  [/^BLOB$/i, "Binary"],
];

/** A coordinate system by its code, or else by the name its own definition
 * gives it: a file may bring a whole definition over several lines. */
function systemName(crs: string): string {
  const text = crs.trim();
  if (text.startsWith("{")) {
    try {
      const { id, name } = JSON.parse(text) as { id?: { authority?: unknown; code?: unknown }; name?: unknown };
      if (id?.authority && id.code) return `${id.authority}:${id.code}`;
      if (typeof name === "string" && name) return name;
    } catch {
      return text;
    }
  }
  return /^\w+\s*\[\s*"([^"]+)"/.exec(text)?.[1] ?? text;
}

function geometryWords(type: string): string {
  const crs = crsOfGeometryType(type);
  // No system is written down. That every dataset is kept in WGS 84 is said
  // where the dataset is described, not guessed at for a column.
  if (crs === null) return "Geometry";
  const name = systemName(crs);
  return `Geometry (${isCanonicalEquivalent(`GEOMETRY('${name}')`) ? "WGS 84" : name})`;
}

export function columnTypeWords(columnType: string): string {
  const type = columnType.trim();
  if (LIST.test(type)) return "List";
  if (/^GEOMETRY(?:\s*\(|$)/i.test(type)) return geometryWords(type);
  return NAMED.find(([pattern]) => pattern.test(type))?.[1] ?? columnType;
}
