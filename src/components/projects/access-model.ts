import { kindWord } from "@/lib/kind-word";
import { unreachedProjects } from "../scope/model";
import type { PersonLabel } from "../sharing/people";
import { activeMembers, listNames, membersLine, namesWithMore } from "../sharing/share-model";
import type { PeopleRead } from "../sharing/use-project-people";
import type { SubjectKind } from "./add-model";

/**
 * Who sees one's work once it is in a project, worked out from what the
 * reader may know and nothing else. A project's owner knows its people by
 * name. Somebody else's project says its owner alone: that others are in it,
 * and how many, is never said. A deactivated person sees nothing, so they
 * are never said to gain or lose anything.
 */

/** A project, as far as the reader may know who is in it. Two are the same by
 * their id alone, which is never shown: two of one owner can have one name. */
export type Place =
  /** One's own: its people, once they are read. */
  | { kind: "own"; id: string; name: string; people: PeopleRead }
  /** Somebody else's: its owner, and nobody besides. */
  | { kind: "theirs"; id: string; name: string; owner: PersonLabel | null }
  /** One the reader has left or was taken out of: not even its name. */
  | { kind: "not-in"; id: string }
  /** One that is made with the change: only the reader is in it. */
  | { kind: "new" };

/** A run of a sentence; the strong ones are names. */
export interface Phrase {
  text: string;
  strong?: true;
}
const strong = (text: string): Phrase => ({ text, strong: true });

/** The active people of one's own project beside its owner; null while they
 * are not known: on their way, or not to be read. */
const known = (place: Place): readonly PersonLabel[] | null =>
  place.kind === "own" && place.people.status === "ready" ? activeMembers(place.people.people) : null;

/** Whom the reader knows to see what is in these places. */
function seers(places: readonly Place[]): Set<string> {
  const names = new Set<string>();
  for (const place of places) {
    for (const person of known(place) ?? []) names.add(person.sqlName);
    if (place.kind === "theirs" && place.owner) names.add(place.owner.sqlName);
  }
  return names;
}

/** Whether somebody besides the reader is in the project, or may be. */
export function othersMayBeIn(place: Place): boolean {
  return place.kind !== "new" && known(place)?.length !== 0;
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
  const everything = along ? `the ${kindWord(noun)} and ${along}` : `the ${kindWord(noun)}`;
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

/** Whom the reader knows to lose what leaves a place: nobody, a list of
 * names, or null where the reader cannot tell who loses it. */
function losers(from: Place, to: Place): PersonLabel[] | null {
  const people = known(from);
  if (people === null) return from.kind === "new" ? [] : null;
  const after = seers([to]), losing = people.filter((p) => !after.has(p.sqlName));
  // Some of them may be in the picked project too, which the reader cannot know.
  return losing.length === 0 || to.kind === "new" || known(to) !== null ? losing : null;
}
type Filed = Exclude<Place, { kind: "new" }>;
const filed = (places: readonly Place[]) => places.filter((place): place is Filed => place.kind !== "new");

/** One sentence each for the places something leaves: the subject's own, and
 * those of the workflows ticked to go along. Those the reader is not in share
 * one, since nothing tells them apart. */
function losses(noun: SubjectKind, from: readonly Place[], workflows: readonly Place[], to: Place): Phrase[] {
  // What is in the picked project already leaves nothing.
  const leaves = (places: readonly Place[]) => filed(places).filter((place) => to.kind === "new" || place.id !== to.id);
  const [ofSubject, along] = [leaves(from), leaves(workflows)];
  const groups = new Map<string, Filed[]>();
  for (const place of new Map([...ofSubject, ...along].map((one) => [one.id, one])).values()) {
    const group = place.kind === "not-in" ? "" : place.id;
    groups.set(group, [...groups.get(group) ?? [], place]);
  }
  return [...groups.values()].flatMap((group) => {
    const [place] = group, losing = losers(place, to);
    if (losing?.length === 0) return [];
    const name = place.kind === "not-in" ? unreachedProjects(group.length) : place.name;
    const isHere = ({ id }: Filed) => group.some((one) => one.id === id);
    const flows = along.filter(isHere).length, named = losing ? name : group.length === 1 ? "it" : "them";
    const what = [
      ofSubject.some(isHere) ? `the ${kindWord(noun)}` : null,
      flows ? (flows === 1 ? `the workflow that leaves ${named}` : `the workflows that leave ${named}`) : null,
    ].filter((part) => part !== null).join(" and ");
    const who = losing ? [strong(namesWithMore(losing.map((p) => p.name)))] : [{ text: "People who are only in " }, strong(name)];
    return [{ text: " " }, ...who, { text: ` will no longer see ${what}.` }];
  }).slice(1);
}

/** The line where several things are added at once: who will no longer see
 * what leaves the projects it was in, in one sentence for all of them. */
export function leavingLine(from: readonly Place[], to: Place): Phrase[] {
  const left = filed(from).map((place) => ({ place, losing: losers(place, to) })).filter(({ losing }) => losing?.length !== 0);
  if (left.length === 0) return [];
  const unnamed = left.filter(({ place }) => place.kind === "not-in").length;
  const names = [...left.flatMap(({ place }) => (place.kind === "not-in" ? [] : [place.name])), ...(unnamed ? [unreachedProjects(unnamed)] : [])];
  if (left.every(({ losing }) => losing !== null)) {
    const people = new Map(left.flatMap(({ losing }) => losing!).map((p) => [p.sqlName, p.name]));
    return [strong(namesWithMore([...people.values()])), { text: ` will no longer see what moves out of ${listNames(names)}.` }];
  }
  return [{ text: "People who are only in " }, strong(listNames(names, "or")), { text: ` will no longer see what moves out of ${left.length === 1 ? "it" : "them"}.` }];
}

/** The line under the projects: who will see what is being put into the
 * picked one, then who will no longer see it. Empty when nobody gains or
 * loses anything. While the people of one's own project are not known it says
 * so without names, since the move can be made before they are.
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
  if (!to) return [];
  const gained = gain(noun, from, to, { data, workflows });
  const lost = noun === "dataset" ? [] : losses(noun, from, workflows.flat(), to);
  return gained.length && lost.length ? [...gained, { text: " " }, ...lost] : [...gained, ...lost];
}

/** Under a dataset a map draws that will not be in the picked project: whoever
 * cannot open it already misses its layer. Nothing where no one else is in
 * that project. */
export function missingLayerLine(to: Place | null, dataset: { goesAlong: boolean; isThere: boolean }): string | null {
  if (!to || to.kind === "new" || to.kind === "not-in" || dataset.goesAlong || dataset.isThere) return null;
  return othersMayBeIn(to) ? `In ${to.name}, only people who can already open this table will see its layer.` : null;
}

/** On a ticked workflow that is in another project than the picked one. */
export function movesOutLine(
  now: { id: string; place: Place } | null,
  destination: { id: string | null } | null,
): string | null {
  if (!now || !destination || now.id === destination.id) return null;
  return `moves out of ${now.place.kind === "own" || now.place.kind === "theirs" ? now.place.name : unreachedProjects(1)}`;
}
