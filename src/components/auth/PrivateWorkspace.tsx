"use client";
import { useEffect, useState, type ReactNode } from "react";
import { Spinner } from "../Spinner";
import { watchPrivateWorkspace } from "./private-workspace";
import { STEP_SAYS, StepSaid } from "./step-line";
import type { StepWords } from "./steps-away";
import styles from "./PrivateWorkspace.module.css";

export function PrivateWorkspace({ accountId, session = null, children }: {
  accountId: string;
  /** The session the page was served to: what is typed and not saved stays in
   * the tab for as long as that lasts. */
  session?: string | null;
  children: ReactNode;
}) {
  const [ready, setReady] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [step, setStep] = useState<StepWords>(null);
  // The document stays with the session it began in: another one loads it anew.
  const [servedTo] = useState(session);
  useEffect(() => watchPrivateWorkspace(accountId, setReady, setWaiting, setStep, servedTo), [accountId, servedTo]);
  return (
    <>
      {/* Drawn alone while the page under it is hidden (globals.css). Always
          there, so that a screen reader hears the words when they come. */}
      <p className={styles.wait} aria-live="polite" data-server-wait>
        {waiting && <><Spinner size={12} />Waiting for the server…</>}
      </p>
      <p className={styles.step} aria-live="polite" data-step-wait data-on={step !== null || undefined}>
        {step && STEP_SAYS[step]}
      </p>
      <StepSaid.Provider value={step}>{ready ? children : null}</StepSaid.Provider>
    </>
  );
}
