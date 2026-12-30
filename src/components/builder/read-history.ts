import type { SharedHistory } from "./shared-history";

/** How long the drawings wait for the history, at most. */
const PATIENCE_MS = 1_000;

/** What can be undone and redone on a map, or null when it cannot be told. */
export async function readHistory(mapId: string): Promise<SharedHistory | null> {
  try {
    const response = await fetch(`/api/maps/${mapId}/history`);
    return response.ok ? (await response.json()) as SharedHistory : null;
  } catch {
    return null;
  }
}

/**
 * The history of this revision of the map, asked for before the map's layers
 * are drawn again. A drawn shape leaves the revision as it is, so nothing in
 * the answers tells whether a drawing is older or newer than the history.
 * Only the order does: a drawing asked for once the history is here holds
 * every shape that the history knows of. A history that takes long, or is
 * one of another revision even when asked again, is null: the layers are
 * drawn without it, and it proves nothing of them.
 */
export async function historyBeforeDrawing(mapId: string, revision: string | null | undefined, asked: Promise<SharedHistory | null>): Promise<SharedHistory | null> {
  let bell: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((go) => { bell = setTimeout(go, PATIENCE_MS, null); });
  try {
    let facts = await Promise.race([asked, late]);
    if (facts && facts.editRevision !== revision) facts = await Promise.race([readHistory(mapId), late]);
    return facts?.editRevision === revision ? facts : null;
  } finally {
    clearTimeout(bell);
  }
}
