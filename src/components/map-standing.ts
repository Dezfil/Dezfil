import { editHeaders } from "@/lib/edit-basis";
import { readApiError } from "./api";
import { serverUnreachable } from "./failure-copy";
import { isOwn, placeIn, type DeletableMap, type MapStanding } from "./map-deletion";
import { readJson } from "./read-failure";
import type { ScopeProject } from "./scope/model";
import { readProjectsDirectory } from "./scope/use-scope-world";
import { askProjectPeople, type PeopleRead } from "./sharing/use-project-people";

/**
 * How a map stands now, asked of the server when its deletion begins: the list
 * may be an hour old, and the map published or shared in another tab since.
 * It always answers. What could not be read is left as not known, which asks
 * the question, and never as nobody.
 */
export async function readStanding(held: DeletableMap, projects: readonly ScopeProject[]): Promise<MapStanding> {
  const now = await readMap(held.id);
  const map = now ?? held;
  const known = await directoryFor(map.projectId, projects);
  const project = known.find((p) => p.id === map.projectId);
  const people: PeopleRead = project && isOwn(project) ? await readPeople(project.id) : { status: "failed" };
  return { map, place: placeIn(map.projectId, known, () => people), ...(now ? {} : { unread: true as const }) };
}

async function readMap(id: string): Promise<DeletableMap | null> {
  const map = await readJson<DeletableMap>("read the map", `/api/maps/${id}`, { cache: "no-store" }).catch(() => null);
  if (typeof map?.published !== "boolean" || typeof map.editRevision !== "string") return null;
  return { id, name: map.name, published: map.published, projectId: map.projectId ?? null, editRevision: map.editRevision };
}

/** The projects one is in, read again where the ones held do not have this
 * one: it can be newer than they are. */
async function directoryFor(projectId: string | null, held: readonly ScopeProject[]): Promise<readonly ScopeProject[]> {
  if (projectId === null || held.some((p) => p.id === projectId)) return held;
  return readProjectsDirectory().catch(() => held);
}

async function readPeople(projectId: string): Promise<PeopleRead> {
  const people = await askProjectPeople(projectId);
  return people ? { status: "ready", people } : { status: "failed" };
}

/** Deletes the map as it was last shown. Null when it is gone, and why not
 * when it is still there. */
export async function deleteMap(map: DeletableMap): Promise<string | null> {
  try {
    const response = await fetch(`/api/maps/${map.id}`, { method: "DELETE", headers: editHeaders(map) });
    return response.ok ? null : await readApiError(response);
  } catch {
    return serverUnreachable("delete the map");
  }
}
