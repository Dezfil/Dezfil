"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MapOverview, TableListing } from "../api";
import { readRecipes } from "../api";
import { asRequest, readList } from "../read-failure";
import { useAsync, type Async } from "../ui/AsyncState";
import type { WorkflowListing } from "../workflow-model";
import type { ProjectOverview } from "./model";

/**
 * The Projects list's composed read: the project overviews, the
 * unscoped map overview (the pictures and the unfiled map count), the
 * workflow-origin listing (displayed workflow counts — never the
 * overview's recipe count) and the whole dataset listing (the pictures'
 * dataset tiles; the unfiled count derives from it), as ONE honest load
 * state: an auxiliary failure fails the read rather than becoming a
 * false zero or an empty picture.
 */

export interface ProjectsWorld {
  projects: ProjectOverview[];
  maps: MapOverview[];
  workflows: WorkflowListing[];
  tables: TableListing[];
}

export async function loadProjectsWorld(): Promise<ProjectsWorld> {
  const [projects, maps, workflows, tables] = await Promise.all([
    asRequest("projects", readList<ProjectOverview>("load the projects", "/api/projects", undefined, { cache: "no-store" })),
    asRequest("maps", readList<MapOverview>("load the maps", "/api/maps", undefined, { cache: "no-store" })),
    asRequest("workflows", readRecipes("workflow")),
    asRequest("tables", readList<TableListing>("load the datasets", "/api/tables", undefined, { cache: "no-store" })),
  ]);
  return { projects, maps, workflows, tables };
}

/** The composite sibling of the collection hook: one async value with
 * an in-place edits overlay (mutations update what is shown; a retry's
 * fresh answer discards them) and a quiet refresh that replaces the
 * shown value without re-entering pending. */
export function useProjectsWorld(): {
  state: Async<ProjectsWorld>;
  retry: () => void;
  mutate: (transform: (world: ProjectsWorld) => ProjectsWorld) => void;
  refresh: () => Promise<void>;
} {
  const { state: loadState, retry } = useAsync<ProjectsWorld>(
    loadProjectsWorld,
    "projects-world",
  );
  const [edits, setEdits] = useState<{
    base: ProjectsWorld | null;
    transforms: ((world: ProjectsWorld) => ProjectsWorld)[];
  } | null>(null);
  // Every mutation bumps the generation; a quiet refresh that started
  // before a newer mutation never overwrites it (the review's catch: a
  // snapshot read pre-create could arrive after and swallow the new
  // project until reload).
  const generation = useRef(0);

  const base = loadState.status === "ready" ? loadState.value : null;
  const baseRef = useRef(base);
  useEffect(() => { baseRef.current = base; }, [base]);
  // A create can finish before the initial composite read. Hold its transform
  // until there is a world to apply it to, and let old async handlers use the
  // current world instead of the pending state they captured.
  const value = base
    ? edits && (edits.base === null || edits.base === base)
      ? edits.transforms.reduce((world, transform) => transform(world), base)
      : base
    : null;

  const mutate = useCallback(
    (transform: (world: ProjectsWorld) => ProjectsWorld) => {
      generation.current += 1;
      setEdits((current) => {
        const basis = baseRef.current;
        const previous = current && (current.base === null || current.base === basis)
          ? current.transforms : [];
        return { base: basis, transforms: [...previous, transform] };
      });
    },
    [],
  );

  const refresh = useCallback(async () => {
    // After a dissolution the memberships change server-side in ways
    // the client cannot derive (a shared dataset keeps its other
    // memberships); a quiet re-read replaces the shown world without a
    // pending flash. A failed refresh keeps what is shown, and a
    // superseded one (a mutation landed after it started) writes
    // nothing.
    const started = generation.current;
    const fresh = await loadProjectsWorld();
    if (generation.current !== started) return;
    setEdits({ base: baseRef.current, transforms: [() => fresh] });
  }, []);

  const reload = useCallback(() => {
    generation.current += 1;
    setEdits(null);
    retry();
  }, [retry]);
  return { state: value ? { status: "ready", value } : loadState, retry: reload, mutate, refresh };
}
