"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { asRequest, failureFacts, readList, saysNotFound } from "../read-failure";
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
 * it failed. A project whose list the server refuses as gone loses its name
 * and its row until a newer read of the directory lists it again.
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

/** The two kept answers, each with the turn of the read it came from, and
 * the turn each refused project was refused in. */
interface Kept<T> {
  projects: { turn: number; value: ScopeProject[] } | null;
  all: { turn: number; value: T[] } | null;
  refused: ReadonlyMap<string, number>;
}

/** What one read brought, with its turn: a slower, older one never takes the
 * place of a newer. */
interface Answer<T> {
  turn: number;
  world: ScopeWorld<T>;
}

export async function readProjectsDirectory(): Promise<ScopeProject[]> {
  const listed = await readList<ScopeProject & { updatedAt: string }>(
    "load the projects",
    "/api/projects",
    undefined,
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

  const [kept, setKept] = useState<Kept<T>>({ projects: null, all: null, refused: new Map() });
  const turns = useRef(0);
  const generation = useRef(0);

  const read = useCallback(async (): Promise<Answer<T>> => {
    turns.current += 1;
    const turn = turns.current;
    const began = generation.current;
    // An answer from before a change never undoes it, and a slower, older one
    // never takes the place of a newer.
    const stale = () => generation.current !== began;
    const newer = (now: { turn: number } | null) => turn > (now?.turn ?? 0);
    const picked = async (id: string) => {
      try {
        return await asRequest<T[]>(SCOPE_READS.picked, fetchScoped(id));
      } catch (cause) {
        if (saysNotFound(failureFacts(cause))) {
          setKept((now) => ({ ...now, refused: new Map(now.refused).set(id, Math.max(turn, now.refused.get(id) ?? 0)) }));
        }
        throw cause;
      }
    };
    const [projects, all, scoped] = await Promise.all([
      asRequest<ScopeProject[]>(SCOPE_READS.projects, readProjectsDirectory()).then((value) => {
        if (!stale()) setKept((now) => (newer(now.projects) ? { ...now, projects: { turn, value } } : now));
        return value;
      }),
      asRequest<T[]>(SCOPE_READS.all, fetchUnscoped()).then((value) => {
        if (!stale()) setKept((now) => (newer(now.all) ? { ...now, all: { turn, value } } : now));
        return value;
      }),
      param === null ? null : picked(param),
    ]);
    // The whole list stands in only where no project was asked for.
    return { turn, world: { projects, all, scoped: param === null ? all : scoped! } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [param]);

  // A project may have any id, "all" among them, so the kind of the scope
  // is part of the key.
  const key = `${kind}:${scope.kind}:${param ?? ""}`;
  const { state: loadState, retry } = useAsync<Answer<T>>(read, key);
  const [edits, setEdits] = useState<(Answer<T> & { key: string }) | null>(null);

  const base = loadState.status === "ready" ? loadState.value : null;
  const current = base ? (edits && edits.key === key && edits.turn >= base.turn ? edits : base) : null;

  const mutate = useCallback(
    (transform: (world: ScopeWorld<T>) => ScopeWorld<T>) => {
      generation.current += 1;
      setEdits((now) => {
        if (!base) return now;
        const from = now && now.key === key && now.turn >= base.turn ? now : base;
        return { key, turn: from.turn, world: transform(from.world) };
      });
      setKept((now) => {
        if (!now.projects || !now.all) return now;
        const all = now.all.value;
        const next = transform({ projects: now.projects.value, all, scoped: all });
        return {
          ...now,
          projects: { ...now.projects, value: next.projects },
          all: { ...now.all, value: next.all },
        };
      });
    },
    [base, key],
  );

  const refresh = useCallback(async () => {
    const started = generation.current;
    const fresh = await read();
    if (generation.current !== started) return;
    setEdits((now) => (now && now.turn > fresh.turn ? now : { key, ...fresh }));
  }, [key, read]);

  // A directory asked before the refusal, or together with it, may still
  // list the project.
  const reached = useCallback(
    (projects: ScopeProject[]) => {
      const listed = kept.projects?.turn ?? 0;
      const gone = (p: ScopeProject) => (kept.refused.get(p.id) ?? -1) >= listed;
      return projects.some(gone) ? projects.filter((p) => !gone(p)) : projects;
    },
    [kept],
  );
  const world = current?.world ?? null;
  const value = useMemo(() => {
    if (!world) return null;
    const projects = reached(world.projects);
    return projects === world.projects ? world : { ...world, projects };
  }, [world, reached]);

  return {
    state: loadState.status === "ready" ? { status: "ready", value: value ?? loadState.value.world } : loadState,
    known: value ?? { projects: kept.projects && reached(kept.projects.value), all: kept.all?.value ?? null },
    retry,
    mutate,
    refresh,
  };
}
