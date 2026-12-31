"use client";

import type { ReactNode } from "react";
import { overDetail, saidOf } from "@/lib/query/plain-engine";
import { Button } from "./Button";
import { IconButton } from "./IconButton";
import { CaretIcon, XIcon } from "./icons";
import styles from "./ErrorNote.module.css";

/** How the application says something went wrong.
 *
 * The voice rule (R10): a plain sentence in the UI face saying what
 * happened and what to do, a dismissal or a retry, and engine detail
 * behind a disclosure.
 *
 * `detail` is for text that came from the engine, and it is not a general
 * licence: unexpected failures are sanitized before they get here, and a
 * raw diagnostic is only for whoever wrote the query. A `message` that
 * still carries the engine's words is taken apart here, so that no screen
 * puts them in sight: its sentence is said, and they go to the disclosure. */
export function ErrorNote({
  message,
  detail,
  detailLabel,
  tone = "danger",
  onRetry,
  retryLabel = "Try again",
  onDismiss,
  announce = true,
  className,
  children,
  ...rest
}: {
  message: ReactNode;
  detail?: string | null;
  detailLabel?: string;
  tone?: "danger" | "warn";
  onRetry?: () => void;
  retryLabel?: string;
  onDismiss?: () => void;
  /** Set false only when this note mirrors a failure whose primary,
   * announcing note renders elsewhere (the builder rail's lane banner) —
   * the mirrored face must not announce the same failure twice. */
  announce?: boolean;
  className?: string;
  children?: ReactNode;
} & Record<`data-${string}`, string | boolean | undefined>) {
  const said = typeof message === "string" && !detail ? saidOf(message) : { message, detail };
  return (
    <div
      {...rest}
      className={className ? `${styles.note} ${className}` : styles.note}
      data-tone={tone}
      role={announce ? "alert" : undefined}
    >
      <div className={styles.body}>
        <p className={styles.message}>{said.detail && !detailLabel && typeof said.message === "string" ? overDetail(said.message) : said.message}</p>
        {said.detail ? <TechnicalDetail detail={said.detail} label={detailLabel} /> : null}
        {(onRetry || children) && (
          <div className={styles.actions}>
            {onRetry && (
              <Button variant="secondary" onClick={onRetry}>
                {retryLabel}
              </Button>
            )}
            {children}
          </div>
        )}
      </div>
      {onDismiss && (
        <IconButton
          className={styles.dismiss}
          tone="danger"
          action="Dismiss"
          icon={<XIcon />}
          onClick={onDismiss}
        />
      )}
    </div>
  );
}

/** The words that are for the reader who goes looking, closed until they do. */
export function TechnicalDetail({
  detail,
  label = "Technical detail",
  className,
}: {
  detail: string;
  label?: string;
  className?: string;
}) {
  return (
    <details className={className ? `${styles.detail} ${className}` : styles.detail}>
      <summary>
        <CaretIcon />
        {label}
      </summary>
      <div className={styles.detailText}>{detail}</div>
    </details>
  );
}
