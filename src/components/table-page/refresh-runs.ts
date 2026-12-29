"use client";

import { useCallback, useSyncExternalStore } from "react";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import type { DataTable } from "../api";
import { onPrivateReset, privateStateOpen } from "../auth/private-state";
import { fetchConnections } from "../connections/connection-view";
import { unexplainedAnswer } from "../failure-copy";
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
}

export interface RefreshResult {
  run: RefreshRun;
  /** The refreshed table, when the answer carried it. */
  table?: DataTable;
}

const runs = new Map<string, RefreshRun>();
const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) listener();
};
onPrivateReset(() => {
  runs.clear();
  tell();
});

function put(id: string, run: RefreshRun): void {
  if (!privateStateOpen()) return;
  runs.set(id, run);
  tell();
}

export function dismissRefresh(id: string): void {
  if (runs.delete(id)) tell();
}

export function useRefreshRun(id: string | null): RefreshRun | null {
  const subscribe = useCallback((listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, []);
  return useSyncExternalStore(subscribe, () => (id === null ? null : runs.get(id) ?? null), () => null);
}

type Answered = { answer: RefreshAnswer; table?: DataTable };

/** The server's answer, or that none of Dezfil's own came: a proxy in front
 * of it answers in its place. Its "busy" handed nothing on; any other of its
 * answers leaves open what happened. */
async function answerOf(response: Response): Promise<Answered> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // No JSON, so not Dezfil's.
  }
  if (response.ok) {
    const table = body as DataTable | null;
    return typeof table?.id === "string" ? { answer: { kind: "done" }, table } : { answer: { kind: "lost" } };
  }
  const error = (body as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  if (typeof error?.code === "string" && Object.hasOwn(ERROR_CATALOGUE, error.code) && typeof error.message === "string") {
    return { answer: { kind: "refused", code: error.code, message: error.message } };
  }
  if (response.status === 429 || response.status === 503) {
    return { answer: { kind: "refused", code: "unexplained", message: unexplainedAnswer(response.status) } };
  }
  return { answer: { kind: "lost" } };
}

async function readAgain(name: string): Promise<ReadAgain> {
  try {
    const response = await fetch(`/api/tables/${encodeURIComponent(name)}`);
    if (response.status === 404) return { kind: "gone" };
    if (!response.ok) return { kind: "unread" };
    return { kind: "table", mark: markOf((await response.json()) as DataTable) };
  } catch {
    return { kind: "unread" };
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

/** Refresh a table and say what came of it. Only a refresh that was called
 * off throws; every other end is an outcome. */
export async function startRefresh(table: RefreshableTable, { release, signal }: { release?: string; signal?: AbortSignal } = {}): Promise<RefreshResult> {
  const before = markOf(table);
  const run = { before, together: (table.refreshedWith ?? 0) > 0, ...(release ? { release } : {}) };
  put(table.id, { ...run, outcome: null });
  let answered: Answered;
  try {
    answered = await answerOf(await fetch(`/api/tables/${encodeURIComponent(table.name)}/refresh`, {
      method: "POST",
      signal,
      ...(release ? { headers: { "content-type": "application/json" }, body: JSON.stringify({ release }) } : {}),
    }));
  } catch (error) {
    if (signal?.aborted) {
      dismissRefresh(table.id);
      throw error;
    }
    answered = { answer: { kind: "lost" } };
  }
  const { answer } = answered;
  const failed = answer.kind !== "done";
  const [now, connection] = failed ? await Promise.all([readAgain(table.name), connectionNow(table)]) : [{ kind: "unread" } as const, null];
  const settled = { ...run, outcome: refreshOutcome({ before, answer, now, connection }) };
  put(table.id, settled);
  return { run: settled, table: answered.table };
}
