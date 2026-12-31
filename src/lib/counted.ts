/** A number of things in words: "1 row", "2 rows", "1,204 rows". The plural is
 * given where an s at the end does not make it. */
export function counted(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-US")} ${noun(n, one, many)}`;
}

/** The word alone, where its number is drawn apart from it. */
export function noun(n: number, one: string, many = `${one}s`): string {
  return n === 1 ? one : many;
}
