"use client";

import { useSyncExternalStore } from "react";
import type { DataTable } from "../api";
import { onPrivateReset, privateStateOpen } from "../auth/private-state";
import { answer, RunError } from "../builder/drawer/run-answers";
import { fetchConnections } from "../connections/connection-view";
import {
  markOf,
  refreshOutcome,
  type ConnectionNow,
  type ReadAgain,
  type RefreshAnswer,
  type RefreshOutcome,
  type TableMark,
} from "./refresh-outcome";

/**
 * The refreshes this browser tab started, kept outside the page that started
 * them: a reader who goes elsewhere in the app and comes back finds the one
 * that still runs, or what it came to. They end with the tab, as the requests
 * themselves do.
 */

export type RefreshableTable = Pick<DataTable, "id" | "name" | "file" | "importedAt" | "createdAt" | "source" | "sourceParams"> & {
  refreshedWith?: number;
};

export interface RefreshRun {
  /** What the table held when the refresh began. */
  before: TableMark;
  /** More tables of the same import change with it. */
  together: boolean;
  /** An Overture release that was asked for, for trying the same again. */
  release?: string;
  /** Null while it runs. */
  outcome: RefreshOutcome | null;
  /** The refreshed table, when the answer carried it. */
  table?: DataTable;
}

const NONE: ReadonlyMap<string, RefreshRun> = new Map();
/** By the table's id; another map after every change. */
let runs = NONE;
/** The requests that are waited for. One that is not here any more has no
 * say in what its table came to. */
const requests = new Map<string, AbortController>();
const listeners = new Set<() => void>();
function change(next: ReadonlyMap<string, RefreshRun>): void {
  runs = next;
  for (const listener of listeners) listener();
}
onPrivateReset(() => {
  requests.clear();
  change(NONE);
});

function put(id: string, run: RefreshRun): void {
  if (privateStateOpen()) change(new Map(runs).set(id, run));
}

export function dismissRefresh(id: string): void {
  if (runs.has(id)) change(new Map([...runs].filter(([each]) => each !== id)));
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useRefreshRuns(): ReadonlyMap<string, RefreshRun> {
  return useSyncExternalStore(subscribe, () => runs, () => NONE);
}

export function useRefreshRun(id: string | null): RefreshRun | null {
  return useSyncExternalStore(subscribe, () => (id === null ? null : runs.get(id) ?? null), () => null);
}

async function readAgain(name: string): Promise<ReadAgain> {
  try {
    return { kind: "table", mark: markOf(await answer<DataTable>("read", fetch(`/api/tables/${encodeURIComponent(name)}`))) };
  } catch (cause) {
    return { kind: cause instanceof RunError && cause.code === "not_found" ? "gone" : "unread" };
  }
}

async function connectionNow(table: RefreshableTable): Promise<ConnectionNow | null> {
  if (table.source !== "postgis") return null;
  const id = String(table.sourceParams?.connectionId ?? "");
  const stored = String(table.sourceParams?.connectionName ?? "");
  try {
    const live = (await fetchConnections()).find((connection) => connection.id === id);
    if (!live) return { id, name: stored, state: "deleted" };
    return { id, name: live.name, state: live.status === "failing" ? "failing" : "works" };
  } catch {
    return { id, name: stored, state: "unread" };
  }
}

/** Refresh a table, unless it is being refreshed. What comes of it is in the
 * store: every end but a cancelled one is an outcome. */
export async function startRefresh(table: RefreshableTable, { release }: { release?: string } = {}): Promise<void> {
  if (runs.get(table.id)?.outcome === null) return;
  const request = new AbortController();
  requests.set(table.id, request);
  const wanted = () => requests.get(table.id) === request;
  const before = markOf(table);
  const run = { before, together: (table.refreshedWith ?? 0) > 0, ...(release ? { release } : {}) };
  put(table.id, { ...run, outcome: null });
  let answered: RefreshAnswer = { kind: "lost" };
  let refreshed: DataTable | undefined;
  try {
    const body = await answer<DataTable | null>("start", fetch(`/api/tables/${encodeURIComponent(table.name)}/refresh`, {
      method: "POST",
      signal: request.signal,
      ...(release ? { headers: { "content-type": "application/json" }, body: JSON.stringify({ release }) } : {}),
    }));
    if (typeof body?.id === "string") {
      answered = { kind: "done" };
      refreshed = body;
    }
  } catch (cause) {
    if (cause instanceof RunError && cause.code !== null) answered = { kind: "refused", code: cause.code, message: cause.message };
  }
  if (!wanted()) return;
  const [now, connection] = answered.kind === "done"
    ? [{ kind: "unread" } as const, null]
    : await Promise.all([readAgain(table.name), connectionNow(table)]);
  if (!wanted()) return;
  requests.delete(table.id);
  put(table.id, { ...run, outcome: refreshOutcome({ before, answer: answered, now, connection }), ...(refreshed ? { table: refreshed } : {}) });
}

/** Wait no longer for a refresh. The server is not asked to stop. */
export function cancelRefresh(id: string): void {
  const request = requests.get(id);
  if (!request) return;
  requests.delete(id);
  request.abort();
  dismissRefresh(id);
}
