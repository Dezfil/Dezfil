"use client";
import { useRef } from "react";
import type { PendingReceipt } from "@/lib/assistant/runs";
import { useFollowingCard } from "./second-press";
import { useCardPlace } from "./transcript-place";
import { useRoomForCard } from "../phone/room-for-card";
import styles from "../AssistantPanel.module.css";

/** The confirmation card: the
 * API's resolved target and consequence for the gate and two buttons, the
 * first with the operation's own word for what it does. Without those words
 * nobody can agree to anything, so only Cancel is offered. No
 * operation identifier is on the card; it lives in the record's
 * inspection. The sentence about sending another message left with spec
 * ruling: while a card waits the input is disabled and Stop, in the Send
 * slot, is the way out, its own label the affordance. */
export function AssistantConfirmation({ pending, promptId, busy, resolve, below }: {
  pending: PendingReceipt | null; promptId: string; busy: boolean; resolve: (actionId: string, approved: boolean) => void;
  /** What the pane says under the card. */
  below?: unknown;
}) {
  const secondPress = useFollowingCard(pending?.id);
  const card = useRef<HTMLDivElement>(null);
  useCardPlace(card, below);
  useRoomForCard(card);
  if (!pending) return null;
  const { confirmation } = pending;
  const answer = (approved: boolean) => { if (!secondPress()) resolve(pending.id, approved); };
  // The gate's words reach the status region through the pane's one
  // announcer (TurnAnnouncements.tsx), never twice.
  return (
    // Its own box, since the card moves a little as it enters.
    <div ref={card} data-card-place>
      <div className={styles.confirm} role="group" aria-labelledby={promptId} data-confirmation>
        <p id={promptId}><strong>{confirmation?.target ?? "Confirm this action?"}</strong></p>
        <p>{confirmation?.consequence ?? "The action details could not be read. Cancel and try a new message."}</p>
        <div className={styles.confirmActions}>
          {confirmation?.button && <button disabled={busy} className={styles.approve} onClick={() => answer(true)}>{confirmation.button}</button>}
          <button disabled={busy} className={styles.deny} onClick={() => answer(false)}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
