import type { DuckDBConnection } from "@duckdb/node-api";
import { isPublicationScope } from "@/lib/publish/publication-scope";
import type { DatasetScope } from "./access";
import { authorityOf } from "./context";
import { closestColumns, enginePosition } from "./engine-message";
import { missingColumn } from "./plain-engine";

/** The statement that failed: a query, and what stood around it. */
export interface Tried {
  conn: DuckDBConnection;
  before: string;
  sql: string;
  after: string;
}

const NAME = `(?:"(?:[^"]|"")+"|[\\p{L}_][\\p{L}\\p{N}_$]*)`;
/** A column with its table's name before it, as a query writes one. */
const QUALIFIED = new RegExp(`^(${NAME}\\s*\\.\\s*)(${NAME})`, "u");
const written = (name: string) => (name.startsWith('"') ? name.slice(1, -1).replace(/""/g, '"') : name).toLowerCase();

/** The engine names the columns that come near to a misspelled one, but not
 * for `c.severty` where `c` stands for a dataset. So it is asked for `severty`
 * alone in the same place, and then whether `c` has what it names. All of it
 * only binds names: no row is read. */
async function ofItsTable(error: Error, { conn, before, sql, after }: Tried): Promise<string[]> {
  const at = enginePosition(error.message, before);
  if (!at) return [];
  const from = sql.split("\n").slice(0, at.line - 1).reduce((n, line) => n + line.length + 1, 0) + at.column - 1;
  const found = QUALIFIED.exec(sql.slice(from));
  if (!found || written(found[2]) !== missingColumn(error.message)?.toLowerCase()) return [];
  const refusal = async (put: string): Promise<Error | null> => {
    try {
      (await conn.prepare(`${before}${sql.slice(0, from)}${put}${sql.slice(from + found[0].length)}${after}`)).destroySync();
      return null;
    } catch (reason) {
      return reason instanceof Error ? reason : null;
    }
  };
  const names: string[] = [];
  for (const name of closestColumns(await refusal(found[2]))) {
    const still = await refusal(`${found[1]}"${name.replace(/"/g, '""')}"`);
    if (still === null || missingColumn(still.message)?.toLowerCase() !== name.toLowerCase()) names.push(name);
  }
  return names;
}

/**
 * What an answer to a query adds for a misspelled column: the names that were
 * likely meant.
 *
 * It goes only with the answer to an account that sent the query itself, whose
 * reach the engine was bound to. A reader of a published map never gets one,
 * and nothing that is kept and read later by somebody else, as a run's record
 * or a layer's stored failure is, may carry one.
 */
export async function columnHint(scope: DatasetScope, error: unknown, tried: Tried): Promise<{ closestNames?: string[] }> {
  if (!(error instanceof Error) || missingColumn(error.message) === null || isPublicationScope(authorityOf(scope))) return {};
  const named = closestColumns(error);
  const names = named.length > 0 ? named : await ofItsTable(error, tried);
  return names.length > 0 ? { closestNames: names } : {};
}
