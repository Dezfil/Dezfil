"use client";
import { Button } from "../../ui/Button";
import { ErrorNote } from "../../ui/ErrorNote";
import { failureWords, type PaneFailure } from "./assistant-words";
import { LimitNote } from "./LimitNote";

/**
 * The pane's rendering boundary for a failure: every assistant failure
 * path (the HTTP response, the stream's error event, an action result,
 * a recovery read) reaches the pane as a structured code with its text,
 * and is worded here for a person. The API's own texts are unchanged;
 * what a person reads is the boundary's.
 */
export function PaneFailureNote({ failure, onDismiss, onReplaceKey }: {
  failure: PaneFailure;
  onDismiss: () => void;
  /** Offered where the person's own key answers: an instance's rejected key is an admin's to replace. */
  onReplaceKey?: () => void;
}) {
  if (failure.code === "assistant_capacity") return <LimitNote sentence={failureWords(failure)} onDismiss={onDismiss} />;
  return <ErrorNote message={failureWords(failure)} detail={failure.detail} onDismiss={onDismiss}>
    {failure.code === "assistant_auth" && onReplaceKey ? <Button variant="secondary" onClick={onReplaceKey}>Replace key</Button> : null}
  </ErrorNote>;
}
