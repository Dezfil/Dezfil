import type { WaitingAction } from "@/lib/assistant/runs";

/**
 * Where a waiting action shows: on the map its message was sent from, and
 * nowhere else. These are the rules alone, over plain facts, so that the
 * card and the dot on the pane's door answer to the same ones: the pane
 * reads the server and keeps the store, and asks here what to do next.
 */

/** What the rules need of an action the server lists as waiting. */
export type Listed = Pick<WaitingAction, "id" | "runId" | "mapId">;

/** A waiting turn this tab has shown or sent. The tab keeps it, because only
 * so can it say later what became of one the server no longer lists. */
export interface RememberedTurn {
  runId: string;
  /** The question as this tab last read it: a request can ask again. */
  actionId: string;
  mapId: string;
  message: string;
  /** This tab sent an approval of that question, and nothing certain has been
   * heard of it since. Written down before the sending, so that it is true
   * after a reload as well. */
  approved?: true;
}

/** The waiting actions of one map, the oldest first: the server lists them in
 * the order their requests began. A page that is no map has none. */
export function waitingOn<T extends Listed>(mapId: string | null, waiting: T[]): T[] {
  return mapId === null ? [] : waiting.filter((action) => action.mapId === mapId);
}

export interface PaneFacts {
  /** The map this page is, or null. */
  here: string | null;
  /** The question the pane shows. */
  shown: { id: string; runId: string } | null;
  /** The request the pane shows as answered and still running. */
  running?: string | null;
  waiting: Listed[];
  remembered: RememberedTurn[];
  /** The person is writing: the message box has the focus and holds text. */
  writing: boolean;
}

/**
 * The one request whose record the pane has to read next, or null when what
 * it shows is right.
 *
 * A card that stands is never exchanged for another: whoever is about to
 * press it would answer a question they have not read. It is read again only
 * when the server lists its question no longer. Questions are told apart by
 * their own id and not by their request, which can ask a second one. A request
 * that was answered somewhere and still runs holds the pane until it ends.
 * Turns this tab knows come next, so that what ended stands before what waits,
 * and then the oldest action that waits here, unless it would take the message
 * box from under somebody's hands.
 */
export function nextRead({ here, shown, running, waiting, remembered, writing }: PaneFacts): { runId: string; because: "gone" | "waiting" } | null {
  if (here === null) return null;
  const stands = (actionId: string) => waiting.some((action) => action.id === actionId);
  if (shown) return stands(shown.id) ? null : { runId: shown.runId, because: "gone" };
  const known = remembered.filter((turn) => turn.mapId === here);
  if (running) return known.some((turn) => turn.runId === running) ? { runId: running, because: "gone" } : null;
  const gone = known.find((turn) => !stands(turn.actionId));
  if (gone) return { runId: gone.runId, because: "gone" };
  const oldest = waitingOn(here, waiting)[0];
  return oldest && !writing ? { runId: oldest.runId, because: "waiting" } : null;
}

/** Whether the dot stands on this map's door. */
export function dotStands(mapId: string | null, waiting: Listed[]): boolean {
  return waitingOn(mapId, waiting).length > 0;
}
