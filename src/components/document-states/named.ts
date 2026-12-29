/** Names up to here are told; the rest is counted. */
const NAMED = 3;

/** Several things in one breath: "Collisions, Hotspots and the legend". */
export function inOneBreath(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  const told = names.length > NAMED ? [...names.slice(0, NAMED), `${names.length - NAMED} more`] : names;
  return `${told.slice(0, -1).join(", ")} and ${told.at(-1)}`;
}
