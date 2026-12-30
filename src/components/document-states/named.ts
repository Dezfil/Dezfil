/** Names up to here are told; the rest is counted. */
const NAMED = 3;

/** Several things in one breath: "Collisions, Hotspots and the legend". Of a
 * longer row only the first are told, as many as `first` says. */
export function inOneBreath(names: readonly string[], first = NAMED): string {
  if (names.length <= 1) return names.join("");
  const told = names.length > NAMED ? [...names.slice(0, first), `${names.length - first} more`] : names;
  return `${told.slice(0, -1).join(", ")} and ${told.at(-1)}`;
}
