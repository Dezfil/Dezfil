"use client";

import { useCallback, useEffect, useRef } from "react";
import type { TableInspection } from "../api";
import { markOf, sameData } from "./refresh-outcome";
import { dismissRefresh, startRefresh, useRefreshRun, type RefreshRun } from "./refresh-runs";

/** The page's hand on its table's refresh: the one that runs or what it came
 * to, wherever in the app it was started. */
export function useTableRefresh(table: TableInspection | null, reread: () => void): {
  run: RefreshRun | null;
  running: boolean;
  /** What came of it, while it is still true of the table shown. */
  note: RefreshRun | null;
  start: (release?: string) => void;
  reload: () => void;
  dismiss: () => void;
} {
  const id = table?.id ?? null;
  const run = useRefreshRun(id);
  const asBefore = table !== null && run !== null && sameData(run.before, markOf(table));
  const refreshed = run?.outcome?.kind === "refreshed";
  // The new data is there: read it, once for each refresh.
  const shown = useRef<RefreshRun | null>(null);
  useEffect(() => {
    if (!refreshed || !asBefore || shown.current === run) return;
    shown.current = run;
    reread();
  }, [run, refreshed, asBefore, reread]);

  const start = useCallback((release?: string) => {
    if (table) void startRefresh(table, { release });
  }, [table]);
  const dismiss = useCallback(() => {
    if (id !== null) dismissRefresh(id);
  }, [id]);
  const reload = useCallback(() => {
    // Whether the other refresh has ended is not known after this either; the
    // table that is read says what there is.
    if (run?.outcome?.kind === "busy") dismiss();
    reread();
  }, [run, dismiss, reread]);
  return {
    run,
    running: run !== null && run.outcome === null,
    note: run !== null && run.outcome !== null && !refreshed && asBefore ? run : null,
    start,
    reload,
    dismiss,
  };
}
