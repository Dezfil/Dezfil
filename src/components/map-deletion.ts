import { firstName } from "@/lib/first-name";
import { othersMayBeIn, type Place } from "./projects/access-model";
import type { ScopeProject } from "./scope/model";
import { activeMembers, namesWithMore } from "./sharing/share-model";
import type { PeopleRead } from "./sharing/use-project-people";

/**
 * What deleting a map costs other people, and whether it is asked about first.
 * A draft nobody else sees goes on the second press of its button. A map that
 * is published, or that somebody else sees or may see, opens a question that
 * says who loses it: where nobody can tell, the question comes too.
 */

/** A map as its deletion needs it. */
export interface DeletableMap {
  id: string;
  name: string;
  published: boolean;
  projectId: string | null;
  editRevision: string;
}

/** A map and the project it is in, as far as they are known now. */
export interface MapStanding {
  map: DeletableMap;
  place: Place | null;
  /** The map itself could not be read again: what is said of it is what the
   * list held. */
  unread?: true;
}

/** The project a map is in, as the directory has it: a project it does not
 * list is one the reader is not in. */
export function placeIn(
  projectId: string | null,
  projects: readonly ScopeProject[],
  peopleOf: (projectId: string) => PeopleRead,
): Place | null {
  if (projectId === null) return null;
  const project = projects.find((p) => p.id === projectId);
  if (!project) return { kind: "not-in", id: projectId };
  return isOwn(project)
    ? { kind: "own", id: projectId, name: project.name, people: peopleOf(projectId) }
    : { kind: "theirs", id: projectId, name: project.name, owner: project.owner ?? null };
}

/** Only a project's owner may know who is in it. */
export const isOwn = (project: ScopeProject) => project.role === undefined || project.role === "owner";

/** Whether the question comes before the map goes. */
export function asksFirst({ map, place, unread }: MapStanding): boolean {
  return !!unread || map.published || (place !== null && othersMayBeIn(place));
}

/** Who loses the map and what stops, a sentence each; none for a draft nobody
 * else sees. A pause leaves the link and the embeds the map's own, and they go
 * with it. */
export function lossLines({ map, place }: MapStanding): string[] {
  const who = place && whoLosesIt(place);
  return [...(who ? [who] : []), ...(map.published ? ["Its link and every embed stop working."] : [])];
}

/** Who else loses what is deleted, a map or a workflow, by the project it is
 * in; null where nobody else can open it. */
export function whoLosesIt(place: Place): string | null {
  if (place.kind === "new") return null;
  if (place.kind === "not-in") return "The people of a project you’re not in lose it too.";
  if (place.kind === "theirs" || place.people.status !== "ready") return `Everyone in ${place.name} loses it too.`;
  const names = activeMembers(place.people.people).map((person) => firstName(person.name));
  if (names.length === 0) return null;
  return `${namesWithMore(names)} ${names.length === 1 ? "loses" : "lose"} it too.`;
}

/** What the question ends on, whatever it cost. */
export const DATASETS_STAY = "This can’t be undone. The datasets stay.";
