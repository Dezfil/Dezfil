/** How long a list of Overture's releases counts as just read. */
export const RELEASES_FRESH_MS = 6 * 60 * 60 * 1000;

/** Whether a release came out before (-1) or after (1) another one. The last
 * part is a number of its own, so `.10` comes after `.9`. */
export function compareReleases(a: string, b: string): number {
  const [dayA, partA] = a.split("."), [dayB, partB] = b.split(".");
  return dayA === dayB ? Math.sign(Number(partA) - Number(partB)) : dayA < dayB ? -1 : 1;
}
