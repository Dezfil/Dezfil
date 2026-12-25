"use client";
import { useEffect, useState, type ReactNode } from "react";
import { Spinner } from "../Spinner";
import { watchPrivateWorkspace } from "./private-workspace";
import styles from "./PrivateWorkspace.module.css";

export function PrivateWorkspace({ accountId, children }: { accountId: string; children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => watchPrivateWorkspace(accountId, setReady, setWaiting), [accountId]);
  return (
    <>
      {/* Drawn alone while the page under it is hidden (globals.css). Always
          there, so that a screen reader hears the words when they come. */}
      <p className={styles.wait} aria-live="polite" data-server-wait>
        {waiting && <><Spinner size={12} />Waiting for the server…</>}
      </p>
      {ready ? children : null}
    </>
  );
}
