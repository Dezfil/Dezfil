"use client";

import { useMemo } from "react";
import { useProjectPeopleNow, type PeopleRead } from "../sharing/use-project-people";
import type { PersonLabel } from "../sharing/people";
import { placeWords, type Place } from "./access-model";

/**
 * What tells projects of one name apart: who is in each, as the pages say it
 * beside a project's name, or a number where that says the same of two. The
 * numbers go by the project and not by the place in a list, so one project has
 * one number everywhere.
 */

/** A project the reader is in. */
interface Reached {
  id: string;
  name: string;
  role?: "owner" | "editor" | "viewer";
  owner?: PersonLabel;
}
const isOwn = (project: Reached) => project.role === undefined || project.role === "owner";

/** One's own project says its people, somebody else's its owner. */
export function reachedPlace(project: Reached, people: PeopleRead | undefined): Place {
  const { id, name, owner = null } = project;
  return isOwn(project) ? { kind: "own", id, name, people: people ?? { status: "loading" } } : { kind: "theirs", id, name, owner };
}

/** The other projects of this name and this one, always in the same order;
 * empty where the name stands alone. */
export function namesakesOf<P extends Reached>(project: P, projects: readonly P[]): P[] {
  const same = projects.filter(({ name }) => name === project.name);
  return same.length > 1 ? same.sort((a, b) => (a.id < b.id ? -1 : 1)) : [];
}

const numbered = (at: number, all: number) => `${at} of ${all}`;
/** Whether a mark counts, where who is in the projects says the same of two. */
export const isNumbered = (mark: string): boolean => /^\d+ of \d+$/.test(mark);

/** The mark of each project whose name is not alone. None yet while the
 * people of one of them are being read. */
export function toldApart(projects: readonly Reached[], people: ReadonlyMap<string, PeopleRead>): Map<string, string> {
  const marks = new Map<string, string>();
  for (const project of projects) {
    const same = namesakesOf(project, projects), places = same.map((one) => reachedPlace(one, people.get(one.id)));
    if (same.length === 0 || places.some((place) => place.kind === "own" && place.people.status === "loading")) continue;
    const words = places.map(placeWords), at = same.indexOf(project);
    const differ = words.every((one, i) => one !== "" && words.indexOf(one) === i);
    marks.set(project.id, differ ? words[at] : numbered(at + 1, same.length));
  }
  return marks;
}

export const nameWithMark = (name: string, mark: string | undefined): string => (mark ? `${name} (${mark})` : name);

/** The marks among these projects. Who is in one's own is asked for those
 * alone whose name is not. */
export function useToldApart(projects: readonly Reached[]): ReadonlyMap<string, string> {
  const people = useProjectPeopleNow(useMemo(
    () => projects.filter((project) => isOwn(project) && namesakesOf(project, projects).length > 0).map(({ id }) => id), [projects]));
  return useMemo(() => toldApart(projects, people), [projects, people]);
}
