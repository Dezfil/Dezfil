import { recordPictureInputs } from "@/lib/pictures/inputs";
import type { AccountScope } from "@/lib/auth/scope";
import { requireReachable } from "@/lib/auth/reach";
import { getTileRecord, type TileRecord } from "@/lib/metadata/tiles";
import { archiveServable, privateTileAccess, tilesUnavailable } from "./access";
import { tileArchiveAttribution } from "./evidence";
import { readTile } from "./serve";
import { isTemplateDocumentId } from "@/lib/templates/ids";

export function privateTileStatus(scope: AccountScope, layerId: string) {
  requireReachable(scope, "layer", layerId);
  return getTileRecord(layerId);
}

const sameArchive = (a: TileRecord | null, b: TileRecord | null) =>
  a?.state === b?.state && a?.fingerprint === b?.fingerprint && a?.builtAt === b?.builtAt;

/** The tag an archive's tiles are kept under: which build it is, and what that
 * build drew. A record that is not a finished build names none, since the
 * archive on disk may be another's. */
function archiveTag(record: TileRecord | null): string | null {
  return record?.state === "ready" && record.builtAt ? `"${record.fingerprint}-${Date.parse(record.builtAt)}"` : null;
}

export interface PrivateTile {
  /** What a browser may keep the tile under, or null when it may not. */
  tag: string | null;
  /** The browser holds it already: nothing was read. */
  held: boolean;
  /** The tile's bytes; null at a spot the archive does not cover. */
  bytes: Uint8Array | null;
}

/**
 * One tile of the layer's archive, for everyone who reaches the map and may
 * be served what the archive drew: checked before the read and again after
 * it, so an archive swapped during the read is never answered under the
 * other's authorization. Anyone else gets the tiles' named failure, whatever
 * they hold: `holds` is asked after the first check.
 */
export async function readPrivateTile(scope: AccountScope, layerId: string, z: number, x: number, y: number,
  holds: (tag: string) => boolean = () => false): Promise<PrivateTile> {
  // A template's layer has no tiles.
  if (isTemplateDocumentId(layerId)) throw tilesUnavailable();
  const access = privateTileAccess(scope, layerId);
  const before = getTileRecord(layerId);
  if (!archiveServable(access, tileArchiveAttribution(layerId, before))) throw tilesUnavailable();
  const tag = archiveTag(before);
  const held = tag !== null && holds(tag);
  const bytes = held ? null : await readTile(layerId, z, x, y);
  const after = getTileRecord(layerId);
  if (!sameArchive(before, after) || !archiveServable(access, tileArchiveAttribution(layerId, after))) throw tilesUnavailable();
  const attribution = tileArchiveAttribution(layerId, after);
  recordPictureInputs(scope, layerId, typeof attribution === "object" ? attribution.inputs : null);
  return { tag, held, bytes };
}
