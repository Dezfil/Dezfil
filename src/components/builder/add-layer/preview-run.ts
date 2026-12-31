import { readApiFailure } from "../../api";
import type { QueryResult } from "../../query-types";
import { beginPreview, dismissFailure, IDLE_PREVIEW, previewRequest, settlePreview, type PreviewSettled, type PreviewState } from "./catalog-state";

/**
 * The runs of one query's preview, and the last one's outcome. It belongs to
 * the query and not to the window that shows it: a window that closes stops
 * nothing, and one that opens starts nothing. A run nobody waits for any
 * more, since a newer one began or the query was dropped, is broken off, and
 * with the request the server stops its query.
 */
export class PreviewRun {
  private state: PreviewState = IDLE_PREVIEW;
  private call: AbortController | null = null;
  private listeners = new Set<() => void>();
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = (): PreviewState => this.state;
  private show(state: PreviewState) {
    this.state = state;
    for (const listener of this.listeners) listener();
  }

  start = (sql: string, mapId?: string): void => {
    if (sql.trim() === "") return;
    this.call?.abort();
    const { signal } = (this.call = new AbortController());
    const [begun, seq] = beginPreview(this.state);
    this.show(begun);
    void this.ask(sql, mapId, signal).then((outcome) => {
      if (!signal.aborted) this.show(settlePreview(this.state, { seq, sql, ...outcome }));
    });
  };
  private async ask(sql: string, mapId: string | undefined, signal: AbortSignal): Promise<Omit<PreviewSettled, "seq" | "sql">> {
    try {
      const response = await fetch("/api/query", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(previewRequest(sql, mapId)),
        signal,
      });
      if (response.ok) {
        const result = (await response.json()) as QueryResult;
        return { result, error: null, ms: result.runtimeMs ?? null };
      }
      const failure = await readApiFailure(response);
      return { result: null, error: failure.message, queryAtFault: failure.queryAtFault, ms: null };
    } catch (e) {
      return { result: null, error: e instanceof Error ? e.message : "The preview request failed.", ms: null };
    }
  }

  /** Closes the note about a failed run. */
  dismiss = (): void => this.show(dismissFailure(this.state));

  /** As before the first run; one on its way is broken off. */
  clear = (): void => {
    this.call?.abort();
    this.call = null;
    this.show({ ...IDLE_PREVIEW, seq: this.state.seq });
  };
}
