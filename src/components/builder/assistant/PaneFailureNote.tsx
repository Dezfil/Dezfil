"use client";
import { Button } from "../../ui/Button";
import { ErrorNote } from "../../ui/ErrorNote";
import { failureWords, replyFailureWords, type PaneFailure } from "./assistant-words";
import { LimitNote } from "./LimitNote";
import styles from "../AssistantPanel.module.css";

interface Ways {
  onDismiss: () => void;
  /** Offered where the person's own key answers: an instance's rejected key is an admin's to replace. */
  onReplaceKey?: () => void;
}
const replaceKey = (failure: PaneFailure, onReplaceKey?: () => void) =>
  failure.code === "assistant_auth" && onReplaceKey ? <Button variant="secondary" onClick={onReplaceKey}>Replace key</Button> : null;

/**
 * The pane's rendering boundary for a failure: every assistant failure
 * path (the HTTP response, an action result, a recovery read) reaches the
 * pane as a structured code with its text, and is worded here for a person.
 * The API's own texts are unchanged; what a person reads is the boundary's.
 */
export function PaneFailureNote({ failure, onDismiss, onReplaceKey }: { failure: PaneFailure } & Ways) {
  if (failure.quiet) return <p className={styles.turnNote} data-pane-note>{failureWords(failure)}</p>;
  if (failure.code === "assistant_capacity") return <LimitNote sentence={failureWords(failure)} onDismiss={onDismiss} />;
  return <ErrorNote message={failureWords(failure)} detail={failure.detail} onDismiss={onDismiss}>{replaceKey(failure, onReplaceKey)}</ErrorNote>;
}

/** What broke, in the turn it broke. Under an older reply it only stands
 * there: it was said when it happened, and offers nothing any more. */
export function ReplyFailureNote({ failure, last, onDismiss, onReplaceKey, onTryAgain }: { failure: PaneFailure; last: boolean; onTryAgain?: () => void } & Ways) {
  const { message, detail } = replyFailureWords(failure);
  return <ErrorNote data-reply-failure message={message} detail={detail} announce={last} onRetry={last ? onTryAgain : undefined} onDismiss={onDismiss}>{last ? replaceKey(failure, onReplaceKey) : null}</ErrorNote>;
}
