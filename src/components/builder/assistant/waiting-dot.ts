"use client";
import { useSyncExternalStore } from "react";
import { conversation } from "./conversation-store";
import { dotStands } from "./waiting-turns";

/** Whether an action of this person's waits on this map, whatever the pane
 * shows: the pane opens closed, so its door has to say it. */
export const useWaitsHere = (mapId: string): boolean =>
  useSyncExternalStore(conversation.subscribe, () => dotStands(mapId, conversation.get().waiting), () => false);

/** The door's name and hint, on the header and over the map on a phone: a dot
 * says nothing to whoever can't see it. */
export const doorName = (open: boolean, waiting = false) =>
  `${open ? "Close" : "Open"} assistant${waiting ? ", an action is waiting" : ""}`;
