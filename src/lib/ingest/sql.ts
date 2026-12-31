/** SQL quoting for trusted statements containing file paths or reader names. */
export function lit(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}
export function ident(s: string): string {
  return `"${s.replace(/"/g, '""')}"`;
}
/** A CSV with these columns as the texts in the file, whatever the engine
 * finds in them. `file` is the path and the reader's options, in SQL. */
export function asTexts(file: string, names: readonly string[]): string {
  return names.length ? `read_csv(${file}, types = {${names.map((name) => `${lit(name)}: 'VARCHAR'`).join(", ")}})` : `read_csv(${file})`;
}
