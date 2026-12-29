import type { MapWithLayers } from "@/lib/metadata/maps";
import { firstName, ownedByOther, type PersonLabel } from "../sharing/people";
import { useSignedInSqlName } from "../sharing/signed-in";

/**
 * The first name of whoever owns this map, when that is not the signed-in
 * person; null on one's own map. Editors and the project's owner work in the
 * builder of a map they do not own, where what is its owner's alone is shown
 * and not offered.
 */
export function useOtherOwner(map: MapWithLayers): string | null {
  const me = useSignedInSqlName();
  const { owner } = map as { owner?: PersonLabel };
  return ownedByOther(owner, me) ? firstName(owner.name) : null;
}
