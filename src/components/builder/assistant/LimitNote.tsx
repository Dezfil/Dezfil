"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { RunSnapshot, WaitingAction } from "@/lib/assistant/runs";
import { Button } from "../../ui/Button";
import { ErrorNote } from "../../ui/ErrorNote";
import { json, RequestError, runPath } from "./assistant-transport";
import { conversation } from "./conversation-store";
import { useLimitNotePlace } from "./transcript-place";
import styles from "./LimitNote.module.css";

/**
 * No place is free for a message: which limit, and what holds the places as
 * far as the person can do something about it. The list is read afresh, with
 * the actions of every map, of a map that is gone and of none. Cancel ends one
 * as Stop would, not done. Where the list can't be read, nothing is said about
 * what to do: the places may all be the person's own.
 */
const read = async () => (await json<{ pending: WaitingAction[] }>("/api/assistant/pending")).pending;

export function LimitNote({ sentence, onDismiss }: { sentence: string; onDismiss: () => void }) {
  const [waiting, setWaiting] = useState<WaitingAction[] | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const note = useRef<HTMLDivElement>(null);
  useLimitNotePlace(note, waiting !== null);
  useEffect(() => {
    let left = false;
    read().then((pending) => { if (!left) setWaiting(pending); }, () => {});
    return () => { left = true; };
  }, []);
  const cancel = async (action: WaitingAction) => {
    setCancelling(action.id); setFailed(null);
    /** How the request ended, null when the server knows none, or undefined
     * while it goes on waiting. */
    const end = async (): Promise<RunSnapshot | null | undefined> => {
      try { return await json<RunSnapshot>(runPath(action.runId), { method: "DELETE" }); }
      catch (e) {
        if (e instanceof RequestError && e.status === 404) return null;
        // Answered somewhere else in the meantime: there is nothing to cancel.
        if ((await read()).some(({ id }) => id === action.id)) return undefined;
        return json<RunSnapshot>(runPath(action.runId));
      }
    };
    const record = await end().catch(() => undefined);
    setCancelling(null);
    if (record === undefined) { setFailed(action.id); return; }
    conversation.cancelled(action, record);
    // A request that has come to its next question stays, with that one.
    const rest = (waiting ?? []).flatMap((row) => row.id !== action.id ? [row] : record?.pending ? [record.pending] : []);
    if (rest.length === 0) onDismiss(); else setWaiting(rest);
  };
  const next = waiting === null ? "" : waiting.length > 0 ? " Answer or cancel a waiting action, then send again." : " Wait for one to finish, then send again.";
  return (
    <div ref={note} data-limit-note>
      <ErrorNote message={sentence + next} onDismiss={onDismiss}>
        {waiting !== null && waiting.length > 0 && (
          <ul className={styles.rows}>
            {waiting.map((action) => (
              <li key={action.id} className={styles.row} data-waiting-row>
                <span className={styles.title}>{action.confirmation?.target ?? "Confirm this action?"}</span>
                {failed === action.id && <span className={styles.failed} role="alert">Couldn&apos;t cancel it. Try again.</span>}
                <span className={styles.ways}>
                  {action.mapId !== null && <Link className={styles.open} href={`/maps/${encodeURIComponent(action.mapId)}`} onClick={onDismiss}>Open map</Link>}
                  <Button busy={cancelling === action.id} disabled={cancelling !== null} onClick={() => void cancel(action)}>Cancel</Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </ErrorNote>
    </div>
  );
}
