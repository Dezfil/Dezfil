import { firstName } from "@/lib/first-name";
import { kindWord } from "@/lib/kind-word";
import type { RemovalPreview } from "@/lib/project-removal";
import { noLongerAvailable } from "../document-states/no-longer-available";
import { unreachedProjects, type ScopeProject } from "../scope/model";
import { ownedByOther, type PersonLabel } from "../sharing/people";
import { nameWithMark, namesakesOf, numbered } from "./told-apart";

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

/** One project it can be taken out of; without a name where the reader is
 * not in it. */
export interface TakeOutPlace {
  id: string;
  name: string | null;
  /** The reader's projects of this name, this one among them, where there is
   * another: whoever names the place tells it apart. */
  namesakes?: readonly ScopeProject[];
}

/** The projects a thing can be taken out of by this person: any it is in
 * where it is their own, and their own projects where it is not. None while
 * it is not known which projects they are in. */
export function takeOutPlaces(
  item: { owner?: PersonLabel | null; projectIds: readonly string[] },
  me: string | null,
  projects: readonly ScopeProject[] | null,
  /** Only this one, on a page that shows one project. */
  only?: string,
): TakeOutPlace[] {
  if (!projects) return [];
  const mine = !ownedByOther(item.owner, me);
  const known = new Map(projects.map((p) => [p.id, p]));
  const namesakes = (project: ScopeProject) => {
    const same = namesakesOf(project, projects);
    return same.length > 0 ? { namesakes: same } : {};
  };
  const ids = item.projectIds.filter((id) => only === undefined || id === only);
  const named = ids.flatMap((id) => {
    const project = known.get(id);
    return project && (mine || project.role === undefined || project.role === "owner") ? [{ id, name: project.name, ...namesakes(project) }] : [];
  }).sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  return mine ? [...named, ...ids.filter((id) => !known.has(id)).map((id) => ({ id, name: null }))] : named;
}

export const placeName = (place: TakeOutPlace): string => place.name ?? unreachedProjects(1);

/** The projects to choose from. Those the reader is not in are told apart by
 * a number: that is all there is to say of them. */
export function placeOptions(places: readonly TakeOutPlace[]): string[] {
  const unnamed = places.filter((place) => place.name === null), one = unreachedProjects(1), words = `${one[0].toUpperCase()}${one.slice(1)}`;
  return places.map((place) => place.name ?? (unnamed.length > 1 ? nameWithMark(words, numbered(unnamed.indexOf(place))) : words));
}

/** What the action is called: its button's hint, and before the thing's name. */
export const takeOutLabel = (places: readonly TakeOutPlace[]): string =>
  places.length > 1 ? "Take out of a project" : "Take out of the project";

/** What the question says once it is known where: what ends, what stays, and
 * whether it can be put back. A sentence each. */
export function takeOutLines(subject: TakeOutSubject, preview: RemovalPreview | null): string[] {
  const { kind } = subject, published = preview?.item.published ?? subject.published;
  const whose = subject.owner ? `${firstName(subject.owner.name)}’s` : "yours";
  const rest = kind === "dataset" ? ", and stays in any other project it is in"
    : kind === "workflow" ? ", and its results stay where they are"
      : published ? ", its tables stay where they are, and its public link keeps working"
        : ", and its tables stay where they are";
  return [
    "People who rely on this project may no longer be able to open it.",
    `Nothing is deleted: the ${kindWord(kind)} stays ${whose}${rest}.`,
    ...(preview && !preview.canPutBack ? ["You can’t put it back yourself."] : []),
  ];
}

/** The thing, the project or the right to it is not there for this person any
 * more. The server answers all of these the same, and a press before may have
 * gone through without an answer, so neither where the thing is nor that
 * nothing changed is said. */
export const goneWords = (kind: TakeOutSubject["kind"]): string => `${noLongerAvailable(kind)} here.`;
export const changedWords = (kind: TakeOutSubject["kind"]): string => `The ${kindWord(kind)} was changed a moment ago. Try again.`;
export const TOO_LATE = "It can’t be put back any more. Nothing changed.";

/** What is said of the list of what uses a dataset where it may lack some. */
export const incompleteWords = (listed: number): string =>
  listed > 0 ? "This list may be incomplete." : "The check for what uses it may be incomplete.";

export const takenOutWords = (name: string, place: TakeOutPlace): string => `${name} taken out of ${placeName(place)}.`;
export const putBackWords = (name: string, projectName: string): string => `${name} is back in ${projectName}.`;

/** It left this project, or came back to it. */
export type PlaceChange = { left: string } | { back: string };

type Filed = { id: string; owner?: PersonLabel | null } & ({ projectId: string | null } | { projectIds: string[] });
export const projectsOf = (item: Filed): readonly string[] =>
  "projectIds" in item ? item.projectIds : item.projectId === null ? [] : [item.projectId];

/** A page's list right after the change, before it is read again. Somebody
 * else's thing goes with the last project it was reached through. */
export function afterChange<T extends Filed>(items: readonly T[], id: string, change: PlaceChange, me: string | null): T[] {
  return items.flatMap((item) => {
    if (item.id !== id) return [item];
    const before = projectsOf(item);
    const ids = "back" in change ? [...before.filter((one) => one !== change.back), change.back] : before.filter((one) => one !== change.left);
    if (ids.length === 0 && ownedByOther(item.owner, me)) return [];
    return [{ ...item, ...("projectIds" in item ? { projectIds: ids } : { projectId: ids.at(-1) ?? null }) }];
  });
}
