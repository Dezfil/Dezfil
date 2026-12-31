import type { GeometryCandidate, GeometryFormat } from "@/lib/geometry-evidence";
import { namedPairs } from "@/lib/coordinate-names";

/** What the reader calls the columns of a file without a header. */
const WITHOUT_A_NAME = /^column\d+$/;

/** Whether the names allow the pair. Many numbers fall into the range of
 * degrees, an age or a share, so the values alone say little; only where a
 * file gave its columns no names there is nothing else to go by. */
function named({ columns, signal }: GeometryCandidate): boolean {
  return signal === "name" || namedPairs(columns).length > 0 || columns.every((name) => WITHOUT_A_NAME.test(name));
}

/** The best of the candidates, in the API's order, that can be proposed to a
 * person: one that is still stored and whose values and names both fit. The
 * values of a pair may be metres, which its candidate counts as unreadable;
 * those of an H3 cell may have gone unchecked, which is null. */
export function fittingCandidate(candidates: readonly GeometryCandidate[], format?: GeometryFormat): GeometryCandidate | null {
  return candidates.find((c) => c.sourceRetained && (format === undefined || c.format === format)
    && (c.format === "pair" ? named(c) : c.sample.readable !== 0)) ?? null;
}

/** Its columns, a pair's as longitude and latitude. */
export function columnsOf({ format, columns, orientations }: GeometryCandidate): string[] {
  const first = orientations?.[0];
  return format === "pair" && first ? [first.lon, first.lat] : [...columns];
}

/** The format and the columns to fill in, for any format or for one; nothing
 * where no column fits, and then the person is asked. */
export function suggestedChoice(candidates: readonly GeometryCandidate[], format?: GeometryFormat): { format: GeometryFormat; columns: string[] } | null {
  const best = fittingCandidate(candidates, format);
  return best && { format: best.format, columns: columnsOf(best) };
}
