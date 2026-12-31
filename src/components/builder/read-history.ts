import type { SharedHistory } from "./shared-history";

/** What can be undone and redone on a map, or null when it cannot be told. */
export async function readHistory(mapId: string): Promise<SharedHistory | null> {
  try {
    const response = await fetch(`/api/maps/${mapId}/history`);
    return response.ok ? (await response.json()) as SharedHistory : null;
  } catch {
    return null;
  }
}
