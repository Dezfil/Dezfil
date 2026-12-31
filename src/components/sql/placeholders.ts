import { PostgreSQL } from "@codemirror/lang-sql";
import { positionAt } from "./error-locate";
import type { SqlPosition } from "../sql-editor-extensions";
import { SNIPPETS, OPEN_TABLE, OPEN_GEOMETRY } from "./sql-snippets";

/** The names a snippet leaves open for the person to write. */
const OPEN = [...new Set([OPEN_TABLE, OPEN_GEOMETRY, ...SNIPPETS.flatMap(({ template }) => template.match(/<\w+>/g) ?? [])])];
const ANY = new RegExp(OPEN.join("|"), "g");
/** Where the same letters say nothing to the engine. */
const TEXT = /Comment|String|QuotedIdentifier/;

/** Names that a snippet left open and that still stand in a query, each once
 * and in the order they stand there, with the place of the first; null where
 * there is none. The engine would only call one a syntax error. Pure. */
export function openNames(sql: string): { names: string[]; at: SqlPosition } | null {
  const found = [...sql.matchAll(ANY)];
  if (found.length === 0) return null;
  const tree = PostgreSQL.language.parser.parse(sql);
  const open = found.filter(({ index }) => !TEXT.test(tree.resolveInner(index, 1).name));
  return open.length === 0 ? null : { names: [...new Set(open.map(([name]) => name))], at: positionAt(sql, open[0].index) };
}
