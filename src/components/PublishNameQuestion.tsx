"use client";

import { useState } from "react";
import { MapNameField } from "./MapNameField";
import home from "./projects/ProjectHome.module.css";
import styles from "./PublishNameQuestion.module.css";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";

/** What the Maps page asks before it publishes a map nobody has named. An
 * emptied field keeps the name there is. */
export function PublishNameQuestion({ name, onClose, onPublish }: {
  name: string;
  onClose: () => void;
  onPublish: (name: string) => void;
}) {
  const [value, setValue] = useState(name);
  const publish = () => onPublish(value.trim() || name);
  return (
    <Dialog label={`Publish ${name}`} className={home.dialog} onClose={onClose}>
      <div className={home.dialogHead}>
        <strong>Publish {name}?</strong>
        <small>Anyone with the link will be able to view it.</small>
      </div>
      <div className={styles.body}>
        <MapNameField value={value} disabled={false} onChange={setValue} onEnter={publish} />
      </div>
      <div className={home.dialogFoot}>
        <Button variant="quiet" onClick={onClose}>Cancel</Button>
        <Button variant="primary" onClick={publish}>Publish map</Button>
      </div>
    </Dialog>
  );
}
