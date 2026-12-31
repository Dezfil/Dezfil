"use client";
import { useEffect, useState, type ReactNode } from "react";
import { Spinner } from "../Spinner";
import { watchPrivateWorkspace } from "./private-workspace";
import type { StepWords } from "./steps-away";
import styles from "./PrivateWorkspace.module.css";

const STEP_SAYS: Record<Exclude<StepWords, null>, string> = {
  saving: "Saving your change…",
  unsaved: "Your change is not saved yet. Go back again to leave without it.",
};

export function PrivateWorkspace({ accountId, children }: { accountId: string; children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [step, setStep] = useState<StepWords>(null);
  useEffect(() => watchPrivateWorkspace(accountId, setReady, setWaiting, setStep), [accountId]);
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
      {ready ? children : null}
    </>
  );
}
