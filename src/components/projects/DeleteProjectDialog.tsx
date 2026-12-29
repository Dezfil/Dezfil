"use client";

import { useMemo } from "react";
import { peopleRead, useProjectPeopleNow } from "../sharing/use-project-people";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { losesAccess, ONLY_THE_PROJECT_GOES } from "./project-words";
import styles from "./ProjectHome.module.css";

/** The question before a project is deleted: who loses access, then what
 * stays. */
export function DeleteProjectDialog({ projectId, projectName, deleting, onClose, onDelete }: {
  projectId: string;
  projectName: string;
  deleting: boolean;
  onClose: () => void;
  onDelete: () => void;
}) {
  const people = useProjectPeopleNow(useMemo(() => [projectId], [projectId]));
  const loses = losesAccess(peopleRead(people.get(projectId)));
  return (
    <Dialog
      label="Delete project"
      onClose={() => {
        if (!deleting) onClose();
      }}
      className={styles.dialog}
    >
      <div className={styles.dialogHead}>
        <strong>Delete {projectName}?</strong>
        <small>
          {loses && (
            <>
              {loses.who && (
                <>
                  <b>{loses.who}</b>{" "}
                </>
              )}
              {loses.rest}{" "}
            </>
          )}
          {ONLY_THE_PROJECT_GOES}
        </small>
      </div>
      <div className={styles.dialogFoot}>
        <Button variant="quiet" onClick={onClose} disabled={deleting}>
          Cancel
        </Button>
        <Button variant="danger" onClick={onDelete} busy={deleting}>
          Delete project
        </Button>
      </div>
    </Dialog>
  );
}
