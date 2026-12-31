import { rethrowStorageFailure } from "@/lib/system/storage-errors";
import { ApiError, QUERY_AT_FAULT } from "@/lib/api/errors";
import { closestNames } from "@/lib/closest-name";
import { UNKNOWN_TABLE_MESSAGE } from "./engine-words";
import { missingColumn } from "./plain-engine";
import { projectionRejection } from "./projection-policy";

/**
 * DuckDB appends the statement it ran to binder/parser/catalog errors —
 * a `LINE n:` quote with a caret under the offending token. For user SQL
 * the statement the server actually ran is the internal probe rewrite
 * (`DESCRIBE SELECT * FROM (…) AS q`), so the quoted block leaks
 * implementation vocabulary into a user-facing sentence. The readable
 * diagnosis always precedes the block: keep it, drop the quote.
 *
 * Only the full quote shape is trimmed — a `LINE n:` line with a caret
 * line under it. A diagnostic that merely begins a line with `LINE n:`
 * (reachable via error()) is content, not the quote, and stays.
 */
export function stripStatementQuote(message: string): string {
  return message.replace(/\n\s*LINE \d+:[^\n]*\n\s*\^[\s\S]*$/, "").trimEnd();
}

/** A 1-based line and column into the SQL the user submitted. */
export interface SqlPosition {
  line: number;
  column: number;
}

/** A 0-based character offset into the SQL, as the parser reports it
 * (json_serialize_sql's `position`), turned into the 1-based line and
 * column the editor marks. Null when the offset is not a usable number.
 * */
export function offsetPosition(
  sql: string,
  offset: unknown,
): SqlPosition | null {
  const at = typeof offset === "string" ? Number(offset) : offset;
  if (typeof at !== "number" || !Number.isInteger(at) || at < 0) return null;
  const clamped = Math.min(at, sql.length);
  const before = sql.slice(0, clamped);
  const line = before.split("\n").length;
  const column = clamped - (before.lastIndexOf("\n") + 1) + 1;
  return { line, column };
}

/**
 * Read the engine's `LINE n:` / caret block back into the user's own
 * coordinates. The caret line is padded to sit under the quoted statement
 * *including* its `LINE n: ` header, so the header's width comes off
 * first. On line one the quoted statement is the probe wrapper around the
 * user's SQL — `prefix` is that wrapper's opening text — so its length
 * comes off too; a caret that lands inside the wrapper itself, or a
 * line-one quote that is not the wrapper, yields null rather than a wrong
 * mark. Later lines quote the user's text directly.
 */
export function enginePosition(
  message: string,
  prefix: string,
): SqlPosition | null {
  const m = /\n\s*LINE (\d+): ([^\n]*)\n( *)\^/.exec(message);
  if (!m) return null;
  const line = Number(m[1]);
  const quoted = m[2];
  const caret = m[3].length - `LINE ${m[1]}: `.length;
  if (!Number.isFinite(line) || line < 1 || caret < 0) return null;
  if (line === 1) {
    if (!quoted.startsWith(prefix)) return null;
    const column = caret - prefix.length;
    if (column < 0) return null;
    return { line: 1, column: column + 1 };
  }
  return { line, column: caret + 1 };
}

export { UNKNOWN_TABLE_MESSAGE };

/** A resource evaluation's refusal of a reference that binds nothing the
 * caller can reach. Its message is ours, built from the reference as written,
 * and is already safe: no engine diagnostic is behind it, so no sanitizer
 * rewrites it, even when the name reads like a file word. */
export class DatasetUnavailable extends ApiError {
  /** The reference as it was written. */
  readonly written: string;
  constructor(written: string, extra: Record<string, unknown> = {}) {
    super("sql_error", `The dataset "${written}" is not available to you.`, 400, extra);
    this.written = written;
  }
}
/** The same for the person whose space the name belongs to: every table there
 * is theirs to see, so one that is not found does not exist. */
export class TableMissing extends ApiError {
  constructor(written: string, extra: Record<string, unknown> = {}) {
    super("table_missing", `The table "${written}" does not exist.`, 400, extra);
  }
}
/** Whether the message is ours, with a name as it was written. */
export const namesReference = (error: unknown): error is DatasetUnavailable | TableMissing =>
  error instanceof DatasetUnavailable || error instanceof TableMissing;
export const DATASET_READ_MESSAGE = "The query's dataset could not be read.";
const FAILED_QUERY_MESSAGE = "The query could not be completed.";
/** The engine's word for it, and that of the readers here. */
const TOO_DEEP = /Max expression depth limit of \d+ exceeded|Maximum call stack size exceeded/;
const TOO_DEEP_MESSAGE = "The query is nested too deeply. Put its inner parts in a WITH clause.";
const ENGINE_PREFIX = /^(?:Catalog|Binder|Parser|Conversion|Invalid(?: Input| Type)?|IO|Permission|Not implemented|Internal|Transaction|Constraint|Serialization|Connection|Syntax|Type) Error:/i;
const ABSENT_TABLE = /(?:Catalog Error:\s*)?(?:Table|Schema|Catalog) with name [\s\S]*? does not exist[!.]?/i;
const FILE_DIAGNOSTIC = /(?:\b(?:IO|Permission) Error:|\b(?:(?:not a|invalid|too small to be a) parquet file|parquet (?:reader|file)|magic bytes|No files found|failed to open file|cannot open file)\b)/i;
const QUOTED_PARQUET_PATH = /(["'])[^"'\r\n]*[\\/][^"'\r\n]*\.parquet\1/i;
const PRIVATE_PATH = /(?:^|[\s"'(:])(?:\/(?!\s)|[a-z]:[\\/]|\\\\|~[\\/])[^\s"')]+/i;

function fileDiagnostic(message: string): boolean {
  return FILE_DIAGNOSTIC.test(message) || QUOTED_PARQUET_PATH.test(message);
}

/** The kinds of error the engine reads and binds a statement with. */
const TEXT_ERROR = /^(?:Parser|Syntax|Binder|Catalog) Error:/i;
/** A dataset replaced since it was mounted, which the engine calls a binder's
 * error too. */
const VIEW_CHANGED = /^Binder Error: Contents of view were altered/i;
const ABSENT_NAME = /^Catalog Error:\s*Table with name ([\s\S]*?) does not exist/i;

/** Whether the engine refused a statement for its text, by the engine's own
 * kind of error. Asked of the first reading only, which binds the names and
 * works on no row. A dataset whose file could not be mounted (`unread`, by
 * view name) is missing to the engine, though the query names it rightly. */
export function refusedForItsText(error: unknown, unread: ReadonlySet<string> = new Set()): boolean {
  if (!(error instanceof Error)) return false;
  const message = stripStatementQuote(error.message);
  if (TOO_DEEP.test(message)) return true;
  if (!TEXT_ERROR.test(message) || VIEW_CHANGED.test(message) || fileDiagnostic(message)) return false;
  const absent = ABSENT_NAME.exec(message)?.[1].replaceAll('"', "").toLowerCase();
  return absent === undefined || ![...unread].some((view) => absent === view || absent.endsWith(`.${view}`));
}

const AMBIGUOUS_TABLE = /^((?:Binder Error: )?)Ambiguous reference to table "([\s\S]*?)" \((?:use: |duplicate alias )[\s\S]*\)$/;
const LOCAL_QUALIFIER = /^(?:"?(?:temp|memory)"?\.)?"?main"?\./i;

/** Two relations going by one name, said with the name as a person wrote it.
 * The engine spells a local table with the catalogue and schema it lives in
 * and offers those spellings as the way out; neither means anything to the
 * person, and the way out is an alias. */
function ambiguousTable(diagnosis: string): string | null {
  const match = AMBIGUOUS_TABLE.exec(diagnosis);
  if (!match) return null;
  const name = match[2].replace(LOCAL_QUALIFIER, "").replace(/^"([\s\S]*)"$/, (_, inner: string) => inner.replace(/""/g, '"'));
  return `${match[1]}Ambiguous reference to table "${name}" (duplicate alias "${name}", explicitly alias one of the tables using "AS my_alias")`;
}

/** Only input-facing diagnosis travels. Engine suggestions and internal
 * statements are never a discovery API; artifact and native-library failures
 * do not disclose filenames, schemas, library internals or stack traces. */
export function safeEngineMessage(message: string): string {
  const quoted = stripStatementQuote(message);
  if (TOO_DEEP.test(quoted)) return TOO_DEEP_MESSAGE;
  if (ABSENT_TABLE.test(quoted)) return UNKNOWN_TABLE_MESSAGE;
  const diagnosis = ambiguousTable(quoted) ?? quoted;
  if (fileDiagnostic(diagnosis)) return DATASET_READ_MESSAGE;
  const withoutSuggestions = diagnosis.split(/\n\s*(?:Did you mean\b|Candidate (?:bindings|functions|tables)\s*:|Candidates\s*:)/i, 1)[0].trimEnd();
  if (PRIVATE_PATH.test(withoutSuggestions) || /\bInternal Error:|__dezfil_|Stack Trace:/i.test(withoutSuggestions)) return FAILED_QUERY_MESSAGE;
  return withoutSuggestions;
}

const CANDIDATES = /\n\s*Candidate bindings\s*:([^\n]*)/i;
/** What the engine offers may hold names this app adds to a dataset. */
const OWN_NAME = /__dezfil_/i;

/** The columns whose names are nearest to the one a query misspelled, out of
 * those the engine found in the tables that the query reads. The engine binds
 * only what the caller may read, so there is no other name among them; all
 * the same they are for whoever wrote the query, and go to nobody else. */
export function closestColumns(error: unknown): string[] {
  if (!(error instanceof Error)) return [];
  const diagnosis = stripStatementQuote(error.message);
  const typed = missingColumn(diagnosis), offered = CANDIDATES.exec(diagnosis)?.[1];
  if (typed === null || !offered) return [];
  const names = [...offered.matchAll(/"((?:[^"]|"")+)"/g)].map((name) => name[1].replace(/""/g, '"'));
  return closestNames(typed, names.filter((name) => !OWN_NAME.test(name)));
}

/** Refusals that must survive per-consumer fallbacks such as numeric-column
 * hints. Other conversion failures keep those consumers' existing treatment. */
export function engineRefusal(error: unknown): ApiError | null {
  if (namesReference(error)) return error;
  const projection = projectionRejection(error);
  if (projection) return projection;
  if (!(error instanceof Error)) return null;
  const message = stripStatementQuote(error.message);
  return ABSENT_TABLE.test(message) || fileDiagnostic(message)
    ? new ApiError("sql_error", safeEngineMessage(message), 400) : null;
}

/** The names a refusal offers, where it has some. */
const named = (names: unknown): { closestNames?: string[] } =>
  Array.isArray(names) && names.length > 0 && names.every((name) => typeof name === "string") ? { closestNames: names } : {};

/** One coded failure at the evaluation boundary, including consumers that do
 * not have their own catch. Existing input positions survive only as numbers,
 * and what says that the text is at fault only as that. */
export function normalizeEngineError(error: unknown): unknown {
  rethrowStorageFailure(error);
  if (namesReference(error)) return error;
  const projection = projectionRejection(error);
  if (projection) return projection;
  if (!(error instanceof Error)) return error;
  if (error instanceof ApiError ? error.code !== "sql_error" : !ENGINE_PREFIX.test(error.message)) return error;
  const position = error instanceof ApiError ? error.extra.position as Partial<SqlPosition> | undefined : undefined;
  const extra = position && Number.isInteger(position.line) && Number.isInteger(position.column) && position.line! > 0 && position.column! > 0
    ? { position: { line: position.line, column: position.column } } : {};
  const fault = error instanceof ApiError && error.extra.queryAtFault === true ? QUERY_AT_FAULT : {};
  const closest = error instanceof ApiError ? named(error.extra.closestNames) : {};
  return new ApiError("sql_error", safeEngineMessage(error.message), error instanceof ApiError ? error.status : 400, { ...extra, ...fault, ...closest });
}

/** Convert a native failure without discarding its policy classification
 * before the diagnostic is sanitized. */
export function sqlError(error: unknown, extra: Record<string, unknown> = {}, fallback = FAILED_QUERY_MESSAGE): ApiError {
  const refusal = engineRefusal(error);
  return new ApiError(refusal?.code ?? "sql_error", refusal?.message ?? safeEngineMessage(error instanceof Error ? error.message : fallback), 400, extra);
}
