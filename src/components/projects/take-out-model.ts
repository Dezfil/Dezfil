import { firstName } from "@/lib/first-name";
import type { RemovalPreview } from "@/lib/project-removal";
import { unreachedProjects, type ScopeProject } from "../scope/model";
import { ownedByOther, type PersonLabel } from "../sharing/people";

/**
 * Taking a map, a workflow or a dataset out of a project: from where one may,
 * what the question says, and what is said afterwards. What ends and what
 * stays are both said. That people may lose it is always said, never whom or
 * how many: what this person may not see would be missing without a word
 * otherwise.
 */

export interface TakeOutSubject {
  kind: "map" | "workflow" | "dataset";
  id: string;
  name: string;
  /** Its owner, where that is somebody else. */
  owner: PersonLabel | null;
  /** A map with a public page. */
  published?: boolean;
}

/** Where it can be taken out: one project, or together all those the reader
 * is not in, which have no names. */
export interface TakeOutPlace {
  ids: string[];
  name: string | null;
}

/** The projects a thing can be taken out of by this person: any it is in
 * where it is their own, and their own projects where it is not. */
export function takeOutPlaces(
  item: { owner?: PersonLabel | null; projectIds: readonly string[] },
  me: string | null,
  projects: readonly ScopeProject[],
  /** Only this one, on a page that shows one project. */
  only?: string,
): TakeOutPlace[] {
  const mine = !ownedByOther(item.owner, me);
  const known = new Map(projects.map((p) => [p.id, p]));
  const ids = item.projectIds.filter((id) => only === undefined || id === only);
  const named = ids.flatMap((id) => {
    const project = known.get(id);
    return project && (mine || project.role === undefined || project.role === "owner") ? [{ ids: [id], name: project.name }] : [];
  }).sort((a, b) => a.name.localeCompare(b.name));
  const unnamed = mine ? ids.filter((id) => !known.has(id)) : [];
  return unnamed.length ? [...named, { ids: unnamed, name: null }] : named;
}

export const placeName = (place: TakeOutPlace): string => place.name ?? unreachedProjects(place.ids.length);

/** What the action is called: its button's hint, and before the thing's name. */
export const takeOutLabel = (places: readonly TakeOutPlace[]): string =>
  places.length > 1 || places[0]?.ids.length > 1 ? "Take out of a project" : "Take out of the project";

/** What the question says once it is known where: what ends, what stays, and
 * whether it can be put back. A sentence each. */
export function takeOutLines(subject: TakeOutSubject, place: TakeOutPlace, preview: RemovalPreview | null): string[] {
  const { kind } = subject, published = preview?.item.published ?? subject.published;
  const whose = subject.owner ? `${firstName(subject.owner.name)}’s` : "yours";
  const rest = kind === "dataset" ? ", and stays in any other project it is in"
    : kind === "workflow" ? ", and its results stay where they are"
      : published ? ", its datasets stay where they are, and its public link keeps working"
        : ", and its datasets stay where they are";
  return [
    `People who rely on ${place.ids.length > 1 ? "these projects" : "this project"} may no longer be able to open it.`,
    `Nothing is deleted: the ${kind} stays ${whose}${rest}.`,
    ...(preview && !preview.canPutBack ? ["You can’t put it back yourself."] : []),
  ];
}

/** What is said of the list of what uses a dataset where it may lack some. */
export const incompleteWords = (listed: number): string =>
  listed > 0 ? "This list may be incomplete." : "The check for what uses it may be incomplete.";

export const takenOutWords = (name: string, place: TakeOutPlace): string => `${name} taken out of ${placeName(place)}.`;
export const putBackWords = (name: string, projectName: string): string => `${name} is back in ${projectName}.`;

/** It left these projects, or came back to this one. */
export type PlaceChange = { left: readonly string[] } | { back: string };

type Filed = { id: string; owner?: PersonLabel | null } & ({ projectId: string | null } | { projectIds: string[] });
export const projectsOf = (item: Filed): readonly string[] =>
  "projectIds" in item ? item.projectIds : item.projectId === null ? [] : [item.projectId];

/** A page's list right after the change, before it is read again. Somebody
 * else's thing goes with the last project it was reached through. */
export function afterChange<T extends Filed>(items: readonly T[], id: string, change: PlaceChange, me: string | null): T[] {
  return items.flatMap((item) => {
    if (item.id !== id) return [item];
    const before = projectsOf(item);
    const ids = "back" in change ? [...before.filter((one) => one !== change.back), change.back] : before.filter((one) => !change.left.includes(one));
    if (ids.length === 0 && ownedByOther(item.owner, me)) return [];
    return [{ ...item, ...("projectIds" in item ? { projectIds: ids } : { projectId: ids.at(-1) ?? null }) }];
  });
}
