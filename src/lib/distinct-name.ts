/**
 * `name`, or the next free one after it where `taken` has it already:
 * "Roads", then "Roads 2", "Roads 3". A name that ends in a digit has the
 * number in brackets, "Census 2020 (2)", or it would read as another year.
 * Capital and small letters are the same name, as a reader sees them.
 */
export function distinctName(name: string, taken: readonly string[]): string {
  const held = new Set(taken.map((one) => one.trim().toLowerCase()));
  const free = (one: string) => !held.has(one.trim().toLowerCase());
  if (free(name)) return name;
  const numbered = (n: number) => (/\d$/.test(name.trim()) ? `${name} (${n})` : `${name} ${n}`);
  let n = 2;
  while (!free(numbered(n))) n += 1;
  return numbered(n);
}
