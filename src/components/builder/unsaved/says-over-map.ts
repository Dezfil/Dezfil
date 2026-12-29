import type { SheetNews } from "../phone/sheet-stops";
import type { FailureKey } from "../use-mutation-lane";

/** The lanes that say it over the map: a save of the map or of a layer. The
 * others say it in the panel. */
export const saysOverMap = (lane: string): boolean => lane === "map" || lane.startsWith("layer:");

/** What went wrong, by where it is said: a phone's panel comes up for what it
 * says itself, and down for what the map says. */
export function sheetNews({ stale, failures, failureTitles }: {
  stale: boolean;
  failures: Partial<Record<FailureKey, string>>;
  failureTitles: Partial<Record<FailureKey, { nth: number }>>;
}): SheetNews {
  const lanes = Object.keys(failures) as FailureKey[];
  return {
    trouble: lanes.filter((lane) => !saysOverMap(lane)).map((lane) => failures[lane]).join("\n"),
    overMap: [...(stale ? ["stale"] : []), ...lanes.filter(saysOverMap).map((lane) => `${lane} ${failureTitles[lane]?.nth}`)].join("\n"),
  };
}
