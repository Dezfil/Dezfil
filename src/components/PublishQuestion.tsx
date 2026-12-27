"use client";

import { useState } from "react";
import { isUntitled } from "@/lib/map-name";
import { PAUSE_LEAD } from "@/lib/publish/published-pause";
import { MapNameField } from "./MapNameField";
import home from "./projects/ProjectHome.module.css";
import styles from "./PublishQuestion.module.css";
import { SharedDatasets } from "./SharedDatasets";
import { usePublishedPause } from "./published-pause";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";

/** What the Maps page asks before it publishes a map: it names the datasets
 * the map reads, since a copy can read one its owner never chose. A map nobody
 * has named is asked for its name too; an emptied field keeps the one there is. */
export function PublishQuestion({ map: { id, name, editRevision }, onClose, onPublish }: {
  map: { id: string; name: string; editRevision: string };
  onClose: () => void;
  onPublish: (name: string) => void;
}) {
  const [value, setValue] = useState(name);
  const paused = usePublishedPause() !== null;
  const publish = () => onPublish(value.trim() || name);
  return (
    <Dialog label={`Publish ${name}`} className={home.dialog} onClose={onClose}>
      <div className={home.dialogHead}>
        <strong>Publish {name}?</strong>
        <small>{paused ? `${PAUSE_LEAD} Its link opens once the pause is lifted.` : "Anyone with the link will be able to view it."}</small>
      </div>
      <div className={styles.body}>
        {isUntitled(name) && <MapNameField value={value} disabled={false} onChange={setValue} onEnter={publish} />}
        <SharedDatasets mapId={id} revision={editRevision} className={styles.datasets} />
      </div>
      <div className={home.dialogFoot}>
        <Button variant="quiet" onClick={onClose}>Cancel</Button>
        <Button variant="primary" onClick={publish}>Publish map</Button>
      </div>
    </Dialog>
  );
}
