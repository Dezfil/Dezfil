import { unreachedProjects } from "../scope/model";
import type { PersonLabel, ProjectPersonWire } from "../sharing/people";
import { membersLine, namesWithMore, orderedPeople } from "../sharing/share-model";
import type { PeopleRead } from "../sharing/use-project-people";
import type { SubjectKind } from "./add-model";

/**
 * Who sees one's work once it is in a project, worked out from what the
 * reader may know and nothing else. A project's owner knows its people by
 * name. Somebody else's project says its owner alone: that others are in it,
 * and how many, is never said. A deactivated person sees nothing, so they
 * are never said to gain or lose anything.
 */

/** A project, as far as the reader may know who is in it. */
export type Place =
  /** One's own: its people, once they are read. */
  | { kind: "own"; name: string; people: PeopleRead }
  /** Somebody else's: its owner, and nobody besides. */
  | { kind: "theirs"; name: string; owner: PersonLabel | null }
  /** One the reader has left or was taken out of: not even its name. */
  | { kind: "not-in" }
  /** One that is made with the change: only the reader is in it. */
  | { kind: "new" };

/** A run of a sentence; the strong ones are names. */
export interface Phrase {
  text: string;
  strong?: true;
}
const strong = (text: string): Phrase => ({ text, strong: true });

/** The active people of one's own project beside its owner, in the order the
 * Share dialog lists them. */
export const activeMembers = (people: readonly ProjectPersonWire[]): ProjectPersonWire[] =>
  orderedPeople(people).filter((p) => p.role !== "owner" && !p.deactivated);

/** The same of a place; null while they are not known. */
const known = (place: Place): readonly PersonLabel[] | null =>
  place.kind === "own" && place.people.status === "ready" ? activeMembers(place.people.people) : null;

const waiting = (place: Place): boolean => place.kind === "own" && place.people.status === "loading";

/** Whom the reader knows to see what is in these places. */
function seers(places: readonly Place[]): Set<string> {
  const names = new Set<string>();
  for (const place of places) {
    for (const person of known(place) ?? []) names.add(person.sqlName);
    if (place.kind === "theirs" && place.owner) names.add(place.owner.sqlName);
  }
  return names;
}

/** Whether somebody besides the reader is in the project, or may be. Not
 * said while its people are on their way. */
export function othersMayBeIn(place: Place): boolean {
  if (place.kind === "new" || waiting(place)) return false;
  return known(place)?.length !== 0;
}

/** What a project in the picker says of its people: nothing on one's own
 * while they are not known. */
export function placeWords(place: Place): string {
  if (place.kind === "new") return ONLY_YOU;
  if (place.kind === "theirs") return place.owner ? `${place.owner.name}’s project` : "";
  if (place.kind === "not-in" || place.people.status !== "ready") return "";
  return membersLine(place.people.people.filter((p) => !p.deactivated)) ?? ONLY_YOU;
}
const ONLY_YOU = "Only you";
export const CURRENT_WORD = "current project";
export const READ_ONLY_WORD = "read-only for now";

/** "the data", "the workflows" or both, as far as any is ticked. */
function tickedWords(data: number, workflows: number): string | null {
  const kinds = [data ? "data" : null, workflows ? "workflows" : null].filter((k) => k !== null);
  return kinds.length ? `the ${kinds.join(" and ")} you tick` : null;
}

function gain(
  noun: SubjectKind,
  from: readonly Place[],
  to: Place,
  ticked: { data: readonly (readonly Place[])[]; workflows: readonly (readonly Place[])[] },
): Phrase[] {
  if (to.kind === "new" || to.kind === "not-in") return [];
  const along = tickedWords(ticked.data.length, ticked.workflows.length);
  const everything = along ? `the ${noun} and ${along}` : `the ${noun}`;
  const people = known(to);
  if (people === null) return [strong(`Everyone in ${to.name}`), { text: ` will see ${everything}.` }];
  // Somebody may see the map already and be new to the data that comes along.
  const gains = (places: readonly Place[]) => {
    const now = seers(places);
    return new Set(people.filter((p) => !now.has(p.sqlName)));
  };
  const toSubject = gains(from);
  const toAny = new Set([toSubject, ...ticked.data.map(gains), ...ticked.workflows.map(gains)].flatMap((s) => [...s]));
  if (toAny.size === 0) return [];
  const names = people.filter((p) => toAny.has(p)).map((p) => p.name);
  return [strong(namesWithMore(names)), { text: ` will see ${toSubject.size > 0 ? everything : along}.` }];
}

function loss(noun: SubjectKind, from: Place, to: Place): Phrase[] {
  const end = { text: ` will no longer see the ${noun}.` };
  const people = known(from);
  if (people !== null) {
    const after = seers([to]);
    const losing = people.filter((p) => !after.has(p.sqlName));
    if (losing.length === 0) return [];
    if (to.kind === "new" || known(to) !== null) return [strong(namesWithMore(losing.map((p) => p.name))), end];
  }
  if (from.kind === "new") return [];
  // Some of them may be in the picked project too, which the reader cannot know.
  const name = from.kind === "not-in" ? unreachedProjects(1) : from.name;
  return [{ text: "People who are only in " }, strong(name), end];
}

/** The line under the projects: who will see what is being put into the
 * picked one, then who will no longer see it. Empty when nobody gains or
 * loses anything, and until the people of one's own projects have answered.
 * A dataset is added and never moved, so nobody loses it. */
export function accessLine(input: {
  noun: SubjectKind;
  /** Every project the subject is in now. */
  from: readonly Place[];
  /** The picked project. */
  to: Place | null;
  /** What is ticked to go along, each as the projects it is in. */
  data?: readonly (readonly Place[])[];
  workflows?: readonly (readonly Place[])[];
}): Phrase[] {
  const { noun, from, to, data = [], workflows = [] } = input;
  if (!to || [to, ...from].some(waiting)) return [];
  const gained = gain(noun, from, to, { data, workflows });
  const lost = noun === "dataset" ? [] : from.flatMap((place) => loss(noun, place, to));
  return gained.length && lost.length ? [...gained, { text: " " }, ...lost] : [...gained, ...lost];
}

/** Under a dataset a map draws that will not be in the picked project: whoever
 * cannot open it already misses its layer. Nothing where no one else is in
 * that project. */
export function missingLayerLine(to: Place | null, dataset: { goesAlong: boolean; isThere: boolean }): string | null {
  if (!to || to.kind === "new" || to.kind === "not-in" || dataset.goesAlong || dataset.isThere) return null;
  return othersMayBeIn(to) ? `In ${to.name}, only people who can already open this dataset will see its layer.` : null;
}

/** On a ticked workflow that is in another project than the picked one. */
export function movesOutLine(
  now: { id: string; place: Place } | null,
  destination: { id: string | null } | null,
): string | null {
  if (!now || !destination || now.id === destination.id) return null;
  return `moves out of ${now.place.kind === "own" || now.place.kind === "theirs" ? now.place.name : unreachedProjects(1)}`;
}
