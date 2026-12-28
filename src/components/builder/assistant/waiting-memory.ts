import { privateStateOpen } from "../../auth/private-state";
import type { RememberedTurn } from "./waiting-turns";

/**
 * The waiting turns this tab knows, in the tab's session storage beside the
 * running request's own entry and under the same rule: a change of account
 * empties it, and a closed tab loses it. A tab the browser put to sleep and
 * loaded again can so still say what became of a card it had shown. The store
 * keeps a handful, each with a message of at most 128 KiB.
 */
export const WAITING_KEY = "dezfil.assistant.waiting";

const known = (value: unknown): value is RememberedTurn => {
  const turn = value as Partial<RememberedTurn> | null;
  return typeof turn?.runId === "string" && typeof turn.actionId === "string" && typeof turn.mapId === "string" && typeof turn.message === "string";
};

export function readRemembered(): RememberedTurn[] {
  if (!privateStateOpen()) return [];
  try {
    const value: unknown = JSON.parse((typeof sessionStorage === "undefined" ? null : sessionStorage.getItem(WAITING_KEY)) ?? "[]");
    return Array.isArray(value) ? value.filter(known) : [];
  } catch { return []; }
}

export function writeRemembered(turns: readonly RememberedTurn[]) {
  try {
    if (typeof sessionStorage === "undefined") return;
    if (turns.length) sessionStorage.setItem(WAITING_KEY, JSON.stringify(turns));
    else sessionStorage.removeItem(WAITING_KEY);
  } catch {
    // A tab whose storage refuses keeps its memory-only state. What stands
    // there from before may lack an approval sent since: better nothing.
    try { sessionStorage.removeItem(WAITING_KEY); } catch { /* It takes nothing at all. */ }
  }
}
