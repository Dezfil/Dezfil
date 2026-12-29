"use client";

import { useEffect, useMemo, useState } from "react";
import { onPrivateReset, privateStateOpen } from "../auth/private-state";
import type { ProjectPersonWire } from "./people";

/**
 * A project's people, read through the project's people route and kept for
 * the page's lifetime: the marks on the Projects page and on the header
 * path read them for the projects the signed-in person owns (a project
 * shared with them already says its owner and their role). The cache is
 * disposable: a change to a project's people announces itself with
 * `invalidateProjectPeople`, and a sign-out drops it. A failed read stays
 * uncached and shows no mark.
 */

export const PEOPLE_CHANGED_EVENT = "dezfil:people-changed";

let cache = new Map<string, ProjectPersonWire[]>();
let inflight = new Map<string, Promise<ProjectPersonWire[] | null>>();
let generation = 0;

function drop(): void {
  cache = new Map();
  inflight = new Map();
  generation += 1;
}
onPrivateReset(drop);
if (typeof window !== "undefined") {
  // Module scope, so the cache is gone before any hook re-reads.
  window.addEventListener(PEOPLE_CHANGED_EVENT, drop);
}

async function readPeople(id: string): Promise<ProjectPersonWire[] | null> {
  try {
    const response = await fetch(`/api/projects/${encodeURIComponent(id)}/people`, { cache: "no-store" });
    if (!response.ok) return null;
    return ((await response.json()) as { people: ProjectPersonWire[] }).people;
  } catch {
    return null;
  }
}

function resolve(id: string): Promise<ProjectPersonWire[] | null> {
  const known = cache.get(id);
  return known ? Promise.resolve(known) : (inflight.get(id) ?? askProjectPeople(id));
}

/** Asks the server who is in a project now; null where that cannot be read. A
 * read already on its way is not joined: it can hold an answer from before
 * somebody was added, and whoever asks here needs one from after it asked. */
export function askProjectPeople(id: string): Promise<ProjectPersonWire[] | null> {
  const started = generation;
  const read = readPeople(id).then((people) => {
    // A read that an invalidation or a newer read overtook writes nothing.
    const newest = inflight.get(id) === read;
    if (people && newest && started === generation && privateStateOpen()) cache.set(id, people);
    if (newest) inflight.delete(id);
    return people;
  });
  inflight.set(id, read);
  return read;
}

/** Whoever changes a project's people calls this; every mounted mark
 * re-reads. */
export function invalidateProjectPeople(): void {
  window.dispatchEvent(new Event(PEOPLE_CHANGED_EVENT));
}

/** The people of each project asked for, as they land. */
export function useProjectPeople(ids: readonly string[]): Map<string, ProjectPersonWire[]> {
  const key = useMemo(() => [...new Set(ids)].sort().join("\n"), [ids]);
  const [known, setKnown] = useState<Map<string, ProjectPersonWire[]>>(() => {
    const seeded = new Map<string, ProjectPersonWire[]>();
    for (const id of ids) {
      const people = cache.get(id);
      if (people) seeded.set(id, people);
    }
    return seeded;
  });
  useEffect(() => {
    const wanted = key ? key.split("\n") : [];
    if (wanted.length === 0) return;
    let cancelled = false;
    const read = () => {
      void Promise.all(wanted.map(async (id) => [id, await resolve(id)] as const)).then((answers) => {
        if (cancelled) return;
        const next = new Map<string, ProjectPersonWire[]>();
        for (const [id, people] of answers) if (people) next.set(id, people);
        setKnown(next);
      });
    };
    read();
    window.addEventListener(PEOPLE_CHANGED_EVENT, read);
    return () => {
      cancelled = true;
      window.removeEventListener(PEOPLE_CHANGED_EVENT, read);
    };
  }, [key]);
  return known;
}

/** How the read of a project's people stands. */
export type PeopleRead =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; people: readonly ProjectPersonWire[] };
const LOADING: PeopleRead = { status: "loading" };
/** The people, once they are known. */
export const peopleRead = (read: PeopleRead | undefined) => (read?.status === "ready" ? read.people : undefined);

/** The people of each project asked for, asked of the server again whenever
 * this mounts and whenever they change: for a page that says who is about to
 * see something, where an hour-old answer would be a wrong one. Until the new
 * answer lands they are loading, whatever the page held before. */
export function useProjectPeopleNow(ids: readonly string[]): ReadonlyMap<string, PeopleRead> {
  const key = useMemo(() => [...new Set(ids)].sort().join("\n"), [ids]);
  const [answers, setAnswers] = useState<ReadonlyMap<string, PeopleRead>>(new Map());
  useEffect(() => {
    const wanted = key ? key.split("\n") : [];
    if (wanted.length === 0) return;
    let round = 0;
    const settle = (mine: number, id: string, answer: PeopleRead) => {
      if (mine === round) setAnswers((current) => new Map(current).set(id, answer));
    };
    const read = () => {
      const mine = ++round;
      for (const id of wanted) {
        void askProjectPeople(id).then((people) => settle(mine, id, people ? { status: "ready", people } : { status: "failed" }));
      }
    };
    const again = () => {
      setAnswers(new Map());
      read();
    };
    read();
    window.addEventListener(PEOPLE_CHANGED_EVENT, again);
    return () => {
      round = -1;
      window.removeEventListener(PEOPLE_CHANGED_EVENT, again);
      // Asked for again later, they are asked of the server again.
      setAnswers(new Map());
    };
  }, [key]);
  return useMemo(
    () => new Map((key ? key.split("\n") : []).map((id) => [id, answers.get(id) ?? LOADING])),
    [key, answers],
  );
}
