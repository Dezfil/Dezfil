"use client";

import { useMemo } from "react";
import { isOwn, placeIn, whoLosesIt } from "./map-deletion";
import home from "./projects/ProjectHome.module.css";
import type { ScopeProject } from "./scope/model";
import { useProjectPeopleNow } from "./sharing/use-project-people";
import { whatStays, type WorkflowListing } from "./workflow-model";

/** What deleting a workflow costs, in its question: who loses it besides its
 * owner, asked of the server as the question opens, and what stays. */
export function WorkflowLoss({ workflow, projects }: { workflow: WorkflowListing; projects: readonly ScopeProject[] }) {
  const { projectId } = workflow;
  const people = useProjectPeopleNow(useMemo(() => projects.filter((p) => p.id === projectId && isOwn(p)).map((p) => p.id), [projects, projectId]));
  const place = placeIn(projectId, projects, (id) => people.get(id) ?? { status: "loading" });
  return (
    <>
      <span aria-live="polite" data-losing>{place && whoLosesIt(place)}</span>
      <span className={home.losing}>{whatStays(workflow.summary.liveOutputs)}</span>
    </>
  );
}
