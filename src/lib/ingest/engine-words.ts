import { ApiError } from "@/lib/api/errors";
import { counted } from "@/lib/counted";
import type { TableFormat } from "@/lib/metadata/tables";
import { RefusedFile } from "./json-system";

/** What a person is told of a file the geospatial reader does not take. */
export const UNREADABLE = "no map data could be read from it";
export const NO_DATES = "its dates cannot be read";
/** How the engine's words begin for a file the reader takes for no kind of its. */
export const NOT_OPENED = "IO Error: Could not open GDAL dataset";
/** What the engine is given to say of a text in this column. */
export const notUtf8 = (column: string) => `its column ${shown(column)} holds text that is not UTF-8`;

const KINDS: Record<string, string> = {
  BIGINT: "a whole number", INTEGER: "a whole number", DOUBLE: "a number", BOOLEAN: "true or false",
  DATE: "a date", TIME: "a time", TIMESTAMP: "a date and time", "TIMESTAMP WITH TIME ZONE": "a date and time",
};
const count = (n: string) => Number(n).toLocaleString("en-US");
/** A piece of the file, short enough for a sentence. */
export function shown(text: string): string {
  const plain = text.replace(/\s+/g, " ");
  return `"${plain.length > 60 ? `${plain.slice(0, 60)}…` : plain}"`;
}

/** The name a file has for a coordinate system, out of the text that says it:
 * an object as GeoJSON writes one, or a plain value. Empty for an object with
 * nothing in it, or nothing but its type. */
export function systemName(said: string): string {
  const text = Buffer.from(said, "latin1").toString("utf8");
  let value: unknown = text;
  try { value = JSON.parse(text); } catch { /* as it is written */ }
  const its = Object(value) as { properties?: Record<string, unknown> | null }, { name, code, urn } = its.properties ?? {};
  const empty = typeof value === "object" && Object.values({ ...its, type: null, properties: null, ...its.properties }).every((one) => one === null);
  return String(name ?? code ?? urn ?? (empty ? "" : typeof value === "string" ? value : text));
}

/** What the engine expected of a line of a CSV and did not find. */
function csvLine(message: string): string | null {
  // The value may be as long as a line may be, and hold any text.
  const cast = message.slice(Math.max(0, message.lastIndexOf('\nError when converting column "'))), named = /^\nError when converting column "([^\n]{1,200}?)"\. Could not convert string "/.exec(cast);
  if (named) {
    const from = named[0].length, to = cast.indexOf(`" to '`, from), kind = /^" to '([A-Z ]+)/.exec(cast.slice(to, to + 60));
    return `column ${shown(named[1])} with ${shown(cast.slice(from, to < 0 ? from + 200 : Math.min(to, from + 200)))}, where the rows before have ${KINDS[kind?.[1].trim() ?? ""] ?? "another kind of value"}`;
  }
  const columns = /\nExpected Number of Columns: (\d+) Found: (\d+)/.exec(message);
  if (columns) return Number(columns[2]) > Number(columns[1]) ? `more than the ${counted(Number(columns[1]), "column")} of the rows before` : `${columns[2]} of the ${counted(Number(columns[1]), "column")} of the rows before`;
  if (message.includes("\nValue with unterminated quote found")) return "a quote that is opened and not closed, or stands inside a quoted value";
  if (message.includes("not utf-8 encoded")) return "text that is not UTF-8: save the file in that encoding";
  const long = /\nMaximum line size of (\d+) bytes exceeded/.exec(message);
  return long ? `more than the ${count(long[1])} bytes a line may have` : null;
}

/** Why the engine could not read a file, for the person whose file it is:
 * where in it, and what was expected. The rest of the engine's message is
 * about the server, the file's place there, its settings and the statement it
 * ran, so nothing of it is passed on that is not picked out here. */
export function whyUnreadable(format: TableFormat, error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (error instanceof RefusedFile) return message;
  if (/^Out of Memory Error/.test(message)) return "the server has too little memory for it";
  if (message.includes(NO_DATES)) return NO_DATES;
  const text = /^Invalid Input Error: (its column "[^\n]{0,61}" holds text that is not UTF-8(?:, in row [\d,]+)?)$/.exec(message);
  if (text) return `${text[1]}: ${format === "geopackage" ? "correct it there" : "save the file in that encoding"}`;
  const twice = /^Binder Error: table "[^"\n]*" has duplicate column name "([^\n]{1,200})"/.exec(message);
  if (twice) {
    return /^(?:geom|fid)$/i.test(twice[1])
      ? `it has a column named ${shown(twice[1])}, a name Dezfil gives to one of its own: rename the column`
      : `it has the column name ${shown(twice[1])} twice, and capital letters make no difference: rename one`;
  }
  const line = format === "csv" ? /^[\w ]{1,40} Error: CSV Error on Line: (\d+)/.exec(message) : null;
  if (line) return `line ${count(line[1])} has ${csvLine(message) ?? "something a CSV cannot have there"}`;
  if (format === "csv") return "its rows and columns could not be made out: it is no CSV, or not in UTF-8";
  if (message.includes("Could not create projection")) return "its projection is not one Dezfil knows";
  if (message.includes("Unsupported geometry type")) return "it has a geometry of a kind Dezfil does not read, such as a curve";
  if (/^Invalid Input Error: Geoparquet (?:column|metadata) /.test(message)) return "its coordinate system or its geometry is written in a way Dezfil does not read: save it as GeoParquet 1.0 or later";
  if (format === "geoparquet") return "it is no Parquet file, or it is damaged";
  return UNREADABLE;
}

/** The refusal of a file the engine could not read. The engine's own error
 * goes with it for the server's use, and never in an answer. */
export function unreadable(format: TableFormat, error: unknown): ApiError {
  const refusal = new ApiError("malformed_file", `The file could not be read as ${format}: ${whyUnreadable(format, error)}`, 422);
  refusal.cause = error;
  return refusal;
}
