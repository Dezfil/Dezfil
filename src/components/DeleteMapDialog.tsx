"use client";

import { useEffect, useId, useRef, useState } from "react";
import { DATASETS_STAY, lossLines, type DeletableMap, type MapStanding } from "./map-deletion";
import { deleteMap } from "./map-standing";
import home from "./projects/ProjectHome.module.css";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { ErrorNote } from "./ui/ErrorNote";

/**
 * The question before a map goes that somebody else sees or that is published:
 * who loses it, what stops, and what stays.
 *
 * It opens on what is known and says the rest once it has been read, so
 * nobody waits for it to open. Delete map waits for that read: where it found
 * something the question did not say, the question says it, and the next press
 * deletes. A refusal keeps the question and says why, and the map is read once
 * more, for a press that follows.
 */
export function DeleteMapDialog({ opening, look, onClose, onDeleted }: {
  /** The map as it is known when the question opens. */
  opening: { standing: MapStanding; reading: Promise<MapStanding> };
  look: (map: DeletableMap) => Promise<MapStanding>;
  onClose: () => void;
  onDeleted: (map: DeletableMap) => void;
}) {
  const said = useId();
  const [standing, setStanding] = useState(opening.standing);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const reading = useRef(opening.reading);
  const open = useRef(false);

  /** Shows what a read finds, unless a newer one has begun or the question is
   * put away. */
  const follow = (read: Promise<MapStanding>) => {
    reading.current = read;
    void read.then((found) => {
      if (open.current && reading.current === read) setStanding(found);
    });
  };
  useEffect(() => {
    open.current = true;
    follow(opening.reading);
    return () => { open.current = false; };
  }, [opening.reading]);

  const { map } = standing;
  const lines = lossLines(standing).join(" ");

  const remove = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const found = await reading.current;
    if (lossLines(found).join(" ") === lines) {
      const refusal = await deleteMap(found.map);
      if (refusal === null) return onDeleted(found.map);
      setError(refusal);
      follow(look(found.map));
    }
    inFlight.current = false;
    setBusy(false);
  };

  return (
    <Dialog
      label={`Delete ${map.name}`}
      describedBy={said}
      className={home.dialog}
      data-delete-map={map.id}
      onClose={() => {
        if (!inFlight.current) onClose();
      }}
    >
      <div className={home.dialogHead}>
        <strong>Delete {map.name}?</strong>
        <small id={said}>
          <span aria-live="polite" data-losing>{lines}</span>
          <span className={home.losing}>{DATASETS_STAY}</span>
        </small>
      </div>
      {error && <ErrorNote className={home.dialogNote} message={error} />}
      <div className={home.dialogFoot}>
        <Button variant="quiet" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="danger" onClick={() => void remove()} busy={busy}>Delete map</Button>
      </div>
    </Dialog>
  );
}
