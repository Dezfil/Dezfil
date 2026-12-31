/** A number of things in words: "1 row", "2 rows", "1,204 rows". The plural is
 * given where an s at the end does not make it. */
export function counted(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}
