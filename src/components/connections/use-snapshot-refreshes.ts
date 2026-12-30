"use client";

import { useEffect, useRef } from "react";
import type { DataTable } from "@/lib/metadata/tables";
import { markOf, sameData } from "../table-page/refresh-outcome";
import { useRefreshRuns, type RefreshRun } from "../table-page/refresh-runs";

export interface SnapshotRow {
  /** As the list has it, or as its refresh has just answered it. */
  table: DataTable;
  /** The refresh that runs, or what it came to while that is still true of
   * the table in the list. */
  run: RefreshRun | null;
}

/**
 * The tables copied from a connection, each with its refresh. The refreshes
 * are kept outside this page, as they are for a table's own: one that was
 * started before the reader left is there when they come back.
 */
export function useSnapshotRefreshes(listed: readonly DataTable[], { reread, onEnded }: {
  /** The new data is there: read the list again. */
  reread: () => void;
  /** A refresh ended, which may have told something about the connection. */
  onEnded: () => void;
}): SnapshotRow[] {
  const runs = useRefreshRuns();
  const rows = listed.map((table): SnapshotRow => {
    const run = runs.get(table.id);
    if (!run) return { table, run: null };
    if (run.outcome === null) return { table, run };
    return sameData(run.before, markOf(table)) ? { table: run.table ?? table, run } : { table, run: null };
  });

  // The answer shows at once; the list catches up behind it, once for each
  // refresh.
  const read = useRef(new WeakSet<RefreshRun>());
  useEffect(() => {
    const unread = rows.flatMap(({ run }) => (run?.outcome?.kind === "refreshed" && !read.current.has(run) ? [run] : []));
    if (unread.length === 0) return;
    for (const run of unread) read.current.add(run);
    reread();
  }, [rows, reread]);

  const going = useRef<string[]>([]);
  const now = rows.filter(({ run }) => run?.outcome === null).map(({ table }) => table.id).join("\n");
  useEffect(() => {
    const ids = now === "" ? [] : now.split("\n");
    const ended = going.current.some((id) => !ids.includes(id));
    going.current = ids;
    if (ended) onEnded();
  }, [now, onEnded]);
  return rows;
}
