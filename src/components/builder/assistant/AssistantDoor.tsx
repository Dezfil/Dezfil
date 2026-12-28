"use client";

import { SparkleIcon } from "../../ui/icons";
import { doorName } from "./waiting-dot";
import dot from "./WaitingDot.module.css";

/**
 * The assistant's door (on three): one control in the header's left
 * action group, after Undo and Redo where the page has them and first
 * where it does not. The accessible name flips with the state and never
 * depends on the visible word, which compact widths hide; the hint arms
 * only while the word hides. The host passes the header's own button
 * treatment.
 */
export interface AssistantDoorProps {
  open: boolean;
  /** An action waits on this map: a dot, and the name says it. SQL and the
   * workflow canvas have none to wait. */
  waiting?: boolean;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  /** Aria-expanded and aria-controls, from the pane's shell. */
  triggerProps: { "aria-expanded": boolean; "aria-controls": string };
  onToggle: () => void;
}

export function AssistantDoor({ open, waiting = false, triggerRef, triggerProps, onToggle, className }: AssistantDoorProps & { className: string }) {
  const name = doorName(open, waiting);
  return (
    <button
      ref={triggerRef}
      type="button"
      className={waiting ? `${className} ${dot.onHeader}` : className}
      aria-label={name}
      data-hint={name}
      data-assistant-door
      data-waiting={waiting || undefined}
      {...triggerProps}
      onClick={onToggle}
    >
      <SparkleIcon />
      <span>Assistant</span>
    </button>
  );
}
