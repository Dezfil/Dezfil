"use client";

import { useCallback, useMemo, type ReactNode } from "react";
import { DeleteMapDialog } from "./DeleteMapDialog";
import { isOwn, placeIn, type DeletableMap, type MapStanding } from "./map-deletion";
import { readStanding } from "./map-standing";
import type { ScopeProject } from "./scope/model";
import { useProjectPeople } from "./sharing/use-project-people";
import { useDeleteQuestion } from "./use-delete-question";

/**
 * The Maps page's question. It opens on what the page holds, and the press
 * that opens it reads the map and its project again: a draft that was
 * published or shared since says so before it goes.
 */
export function useMapDelete({ maps, projects, onDeleted }: {
  /** The maps of one's own that can be deleted here. */
  maps: readonly DeletableMap[];
  projects: readonly ScopeProject[];
  /** The map is gone: the list removes it. */
  onDeleted: (map: DeletableMap) => void;
}): { ask: (map: DeletableMap, bin: HTMLElement) => void; dialog: ReactNode } {
  const own = useMemo(() => {
    const holding = new Set(maps.map((m) => m.projectId));
    return projects.filter((p) => isOwn(p) && holding.has(p.id)).map((p) => p.id);
  }, [maps, projects]);
  const people = useProjectPeople(own);
  const look = useCallback((map: DeletableMap) => readStanding(map, projects), [projects]);
  const { ask, dialog } = useDeleteQuestion<{ standing: MapStanding; reading: Promise<MapStanding> }>((opening, { close, gone }) => (
    <DeleteMapDialog
      opening={opening}
      look={look}
      onClose={close}
      onDeleted={(map) => {
        gone();
        onDeleted(map);
      }}
    />
  ));
  return {
    ask: (map, bin) => ask({
      standing: {
        map,
        place: placeIn(map.projectId, projects, (id) => {
          const known = people.get(id);
          return known ? { status: "ready", people: known } : { status: "loading" };
        }),
      },
      reading: look(map),
    }, bin),
    dialog,
  };
}
