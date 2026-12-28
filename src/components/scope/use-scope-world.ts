"use client";

import { useCallback, useRef, useState } from "react";
import { asRequest, readJson } from "../read-failure";
import { useAsync, type Async } from "../ui/AsyncState";
import { SCOPE_READS, scopeParam, type ProjectScope, type ScopeProject } from "./model";

/**
 * One scope world per screen: the project directory, the unscoped
 * listing of the kind (the popover's counts) and the documented
 * server-scoped listing for the active results — one
 * pending/failed/ready state keyed to the address, so a superseded
 * scope's answer cannot repaint a newer one (the keyed-async contract;
 * the several answers are not an atomic snapshot). An unknown, empty or
 * deleted scope is SENT THROUGH and surfaces the listing's own refusal
 * as the failure state — never a silent All. Mutations overlay in
 * place; the quiet refresh is generation-guarded so a read that started
 * before a newer mutation writes nothing.
 *
 * The projects' names and the whole list are also kept on their own, each
 * from the newest read of it that answered: the project filter draws its
 * name, its rows and their counts from them while a list loads or after
 * it failed.
 */

export interface ScopeWorld<T> {
  /** Every project the reader reaches, with its owner and their role. */
  projects: ScopeProject[];
  /** The unscoped collection: counts and, under All, the results. */
  all: T[];
  /** The active scope's results (=== all under All projects). */
  scoped: T[];
}

/** What the filter can say whatever the list is doing; null is not read yet. */
export interface KnownScopes<T> {
  projects: ScopeProject[] | null;
  all: T[] | null;
}

/** The two kept answers, each with the turn of the read it came from. */
interface Kept<T> {
  projects: { turn: number; value: ScopeProject[] } | null;
  all: { turn: number; value: T[] } | null;
}

export async function readProjectsDirectory(): Promise<ScopeProject[]> {
  const listed = await readJson<(ScopeProject & { updatedAt: string })[]>(
    "load the projects",
    "/api/projects",
    { cache: "no-store" },
  );
  // The popover follows the Projects screen's default order: most
  // recently updated first (the listing itself arrives by creation).
  return [...listed].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function useScopeWorld<T>(opts: {
  kind: string;
  scope: ProjectScope;
  fetchUnscoped: () => Promise<T[]>;
  /** The documented composed listing; the raw address value rides
   * through so the server's own refusal reaches the failure state. */
  fetchScoped: (param: string) => Promise<T[]>;
}): {
  state: Async<ScopeWorld<T>>;
  known: KnownScopes<T>;
  retry: () => void;
  mutate: (transform: (world: ScopeWorld<T>) => ScopeWorld<T>) => void;
  refresh: () => Promise<void>;
} {
  const { kind, scope, fetchUnscoped, fetchScoped } = opts;
  const param = scope.kind === "invalid" ? "" : scopeParam(scope);

  const [kept, setKept] = useState<Kept<T>>({ projects: null, all: null });
  const turns = useRef(0);
  const generation = useRef(0);

  const load = useCallback(async (): Promise<ScopeWorld<T>> => {
    turns.current += 1;
    const turn = turns.current;
    const began = generation.current;
    // An answer from before a change never undoes it, and a slower, older one
    // never takes the place of a newer.
    const stale = () => generation.current !== began;
    const newer = (now: { turn: number } | null) => turn > (now?.turn ?? 0);
    const [projects, all, scoped] = await Promise.all([
      asRequest<ScopeProject[]>(SCOPE_READS.projects, readProjectsDirectory()).then((value) => {
        if (!stale()) setKept((now) => (newer(now.projects) ? { ...now, projects: { turn, value } } : now));
        return value;
      }),
      asRequest<T[]>(SCOPE_READS.all, fetchUnscoped()).then((value) => {
        if (!stale()) setKept((now) => (newer(now.all) ? { ...now, all: { turn, value } } : now));
        return value;
      }),
      param === null ? null : asRequest<T[]>(SCOPE_READS.picked, fetchScoped(param)),
    ]);
    return { projects, all, scoped: scoped ?? all };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [param]);

  const { state: loadState, retry } = useAsync<ScopeWorld<T>>(
    load,
    // A project may have any id, "all" among them, so the kind of the scope
    // is part of the key.
    `${kind}:${scope.kind}:${param ?? ""}`,
  );
  const [edits, setEdits] = useState<{
    base: ScopeWorld<T>;
    value: ScopeWorld<T>;
  } | null>(null);

  const base = loadState.status === "ready" ? loadState.value : null;
  const value = base ? (edits && edits.base === base ? edits.value : base) : null;

  const mutate = useCallback(
    (transform: (world: ScopeWorld<T>) => ScopeWorld<T>) => {
      generation.current += 1;
      setEdits((current) => {
        const from =
          current && base && current.base === base ? current.value : base;
        if (!from || !base) return current;
        return { base, value: transform(from) };
      });
      setKept((now) => {
        if (!now.projects || !now.all) return now;
        const all = now.all.value;
        const next = transform({ projects: now.projects.value, all, scoped: all });
        return {
          projects: { ...now.projects, value: next.projects },
          all: { ...now.all, value: next.all },
        };
      });
    },
    [base],
  );

  const refresh = useCallback(async () => {
    const started = generation.current;
    const fresh = await load();
    if (generation.current !== started) return;
    setEdits(base ? { base, value: fresh } : null);
  }, [base, load]);

  return {
    state: value ? { status: "ready", value } : loadState,
    known: value ?? { projects: kept.projects?.value ?? null, all: kept.all?.value ?? null },
    retry,
    mutate,
    refresh,
  };
}
