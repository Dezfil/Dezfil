"use client";

import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { putAwayArmedDelete, type CardDelete } from "./CardDelete";
import { DeleteMapDialog } from "./DeleteMapDialog";
import { asksFirst, isOwn, placeIn, type DeletableMap, type MapStanding } from "./map-deletion";
import { deleteMap, readStanding } from "./map-standing";
import type { ScopeProject } from "./scope/model";
import { useProjectPeople } from "./sharing/use-project-people";
import { useCardLanding } from "./use-card-landing";

type BinProps = Pick<React.ComponentProps<typeof CardDelete>, "disabled" | "onAsk" | "onArmed" | "onConfirm">;

interface Question {
  button: HTMLElement | null;
  standing: MapStanding;
  reading: Promise<MapStanding>;
}

/**
 * How the Maps page deletes a map. A draft nobody else sees goes on the second
 * press of its bin; any other opens the question. What the page holds decides
 * at the first press, and that press reads the map and its project again: a
 * draft that was published or shared since asks after all, by itself when the
 * read lands, or in place of the deletion when the second press came first.
 * Only a read that says that nobody else is concerned lets the second press
 * delete.
 */
export function useMapDelete({ maps, projects, onDeleted, onRefused }: {
  /** The maps of one's own that can be deleted here. */
  maps: readonly DeletableMap[];
  projects: readonly ScopeProject[];
  /** The map is gone: the list removes it. */
  onDeleted: (map: DeletableMap) => void;
  /** Why a draft deleted on the second press is still there. */
  onRefused: (why: string) => void;
}): { bin: (map: DeletableMap) => BinProps; dialog: ReactNode } {
  const own = useMemo(() => {
    const holding = new Set(maps.map((m) => m.projectId));
    return projects.filter((p) => isOwn(p) && holding.has(p.id)).map((p) => p.id);
  }, [maps, projects]);
  const people = useProjectPeople(own);
  /** The question that is open, and behind it any whose read came while it
   * was: a question never turns into one about another map. */
  const [questions, setQuestions] = useState<readonly Question[]>([]);
  const ask = (question: Question) =>
    setQuestions((open) => (open.some((q) => q.standing.map.id === question.standing.map.id) ? open : [...open, question]));
  const asking = questions[0];
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const landFrom = useCardLanding(asking !== undefined);
  /** The read begun by the press that armed a bin, while it is armed. */
  const armed = useRef<{ id: string; button: HTMLElement | null; reading: Promise<MapStanding> } | null>(null);

  const look = useCallback((map: DeletableMap) => readStanding(map, projects), [projects]);
  const held = (map: DeletableMap): MapStanding => ({
    map,
    place: placeIn(map.projectId, projects, (id) => {
      const known = people.get(id);
      return known ? { status: "ready", people: known } : { status: "loading" };
    }),
  });

  const bin = (map: DeletableMap): BinProps => {
    const standing = held(map);
    return {
      disabled: deletingId === map.id,
      onAsk: asksFirst(standing)
        ? (button) => {
            armed.current = null;
            putAwayArmedDelete();
            // Where the focus returns to: a browser need not focus a button that is clicked.
            button.focus();
            ask({ button, standing, reading: look(map) });
          }
        : undefined,
      onArmed: (on, button) => {
        if (!on) {
          if (armed.current?.id === map.id) armed.current = null;
          return;
        }
        button?.focus();
        const reading = look(map);
        const mine = armed.current = { id: map.id, button, reading };
        void reading.then((found) => {
          if (armed.current !== mine || !asksFirst(found)) return;
          armed.current = null;
          putAwayArmedDelete();
          ask({ button, standing: found, reading });
        });
      },
      onConfirm: async () => {
        const { button, reading } = armed.current?.id === map.id ? armed.current : { button: null, reading: look(map) };
        // This press answers for the read now, so it opens nothing by itself.
        armed.current = null;
        setDeletingId(map.id);
        const found = await reading;
        if (asksFirst(found)) {
          ask({ button, standing: found, reading });
        } else {
          // The card is what was confirmed: a map changed since is refused.
          const refusal = await deleteMap(map);
          if (refusal === null) onDeleted(map);
          else onRefused(refusal);
        }
        setDeletingId((id) => (id === map.id ? null : id));
      },
    };
  };

  const close = () => setQuestions((open) => open.slice(1));
  const dialog = asking && (
    <DeleteMapDialog
      key={asking.standing.map.id}
      opening={asking}
      look={look}
      onClose={close}
      onDeleted={(map) => {
        if (asking.button) landFrom(asking.button);
        onDeleted(map);
        close();
      }}
    />
  );
  return { bin, dialog };
}
