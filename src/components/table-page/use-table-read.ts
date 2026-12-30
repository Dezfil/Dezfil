"use client";

import { useCallback, useState } from "react";
import { readApiError, type TableInspection } from "../api";
import { useAsync, type Async } from "../ui/AsyncState";

/**
 * A table as its page reads it. Read again, the table that was read stays on
 * the screen until the new one is there, and after a reading that failed: a
 * page that empties itself would take the reader's place from them.
 */
export function useTableRead(name: string): {
  /** The first reading, or the first of another table. */
  state: Async<TableInspection>;
  table: TableInspection | null;
  /** Why the last reading brought nothing new, while an older one stands. */
  rereadError: string | null;
  rereading: boolean;
  retry: () => void;
  reread: () => void;
  /** Show at once what a write has answered, until the table is read again. */
  take: (facts: Partial<TableInspection>) => void;
} {
  const [version, setVersion] = useState(0);
  const key = `${name}:${version}`;
  const { state, retry } = useAsync<TableInspection>(async () => {
    const response = await fetch(`/api/tables/${encodeURIComponent(name)}`);
    if (!response.ok) throw new Error(await readApiError(response));
    return (await response.json()) as TableInspection;
  }, key);
  const [kept, setKept] = useState<{ name: string; key: string; table: TableInspection } | null>(null);
  if (state.status === "ready" && kept?.key !== key) setKept({ name, key, table: state.value });
  const older = kept !== null && kept.name === name ? kept.table : null;
  const table = state.status === "ready" ? state.value : older;
  return {
    state,
    table,
    rereadError: state.status === "failed" && older ? state.error : null,
    rereading: state.status === "pending" && older !== null,
    retry,
    reread: useCallback(() => setVersion((n) => n + 1), []),
    take: useCallback((facts) => setKept((was) => (was ? { ...was, table: { ...was.table, ...facts } } : was)), []),
  };
}
