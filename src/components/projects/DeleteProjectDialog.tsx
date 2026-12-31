"use client";

import { useMemo } from "react";
import { DeleteQuestion } from "../DeleteQuestion";
import { peopleRead, useProjectPeopleNow } from "../sharing/use-project-people";
import { invalidateProjects } from "../shell/use-project-name";
import { losesAccess, ONLY_THE_PROJECT_GOES } from "./project-words";

/** The question before a project is deleted, on its page and on the Projects
 * page: who loses access, then what stays. */
export function DeleteProjectDialog({ projectId, projectName, onClose, onDeleted }: {
  projectId: string;
  projectName: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const people = useProjectPeopleNow(useMemo(() => [projectId], [projectId]));
  const loses = losesAccess(peopleRead(people.get(projectId)));
  return (
    <DeleteQuestion
      name={projectName}
      what="project"
      remove={async () => {
        const response = await fetch(`/api/projects/${projectId}`, { method: "DELETE" });
        if (response.ok) invalidateProjects();
        return response;
      }}
      onClose={onClose}
      onDeleted={onDeleted}
    >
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
    </DeleteQuestion>
  );
}
