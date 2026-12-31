/**
 * `name`, or the next free one after it where `taken` has it already:
 * "Roads", then "Roads 2", "Roads 3". A name that ends in a digit has the
 * number in brackets, "Census 2020 (2)", or it would read as another year.
 * Capital and small letters are the same name, as a reader sees them. Where a
 * name may have `longest` characters, the number takes the place of the last.
 */
export function distinctName(name: string, taken: readonly string[], longest = Infinity): string {
  const held = new Set(taken.map((one) => one.trim().toLowerCase()));
  const free = (one: string) => !held.has(one.trim().toLowerCase());
  if (free(name)) return name;
  const numbered = (n: number) => {
    const mark = /\d$/.test(name.trim()) ? ` (${n})` : ` ${n}`;
    // Half of a character written in two parts goes with the rest of it.
    const kept = name.length + mark.length <= longest ? name : name.slice(0, longest - mark.length).replace(/[\ud800-\udbff]$/, "").trimEnd();
    return `${kept}${mark}`;
  };
  let n = 2;
  while (!free(numbered(n))) n += 1;
  return numbered(n);
}
