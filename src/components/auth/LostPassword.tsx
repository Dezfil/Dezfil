"use client";
import { useId, useState } from "react";
import { Button } from "@/components/ui/Button";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { ChevronIcon, ExternalIcon } from "@/components/ui/icons";
import { ADMIN_RECOVERY_URL } from "@/lib/docs-site";
import styles from "./EntryScreen.module.css";
import { forgotLine } from "./entry-settings";

/** What an admin locked out of a Docker or Docker Compose install runs on the
 * server: both name the container dezfil, and the image puts the command on
 * its PATH. Other installs follow the documentation link beside it. */
export const RESET_PASSWORD_COMMAND = "docker exec -it dezfil reset-password";

/** Under the sign-in button: who to ask about a lost password and, for the
 * person who runs the instance, the way back in from the server. An admin
 * who forgot the password has nobody to ask, so this line never depends on
 * the contact named in Settings. */
export function LostPassword({ contact }: { contact: string | null | undefined }) {
  const [open, setOpen] = useState(false), [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const panel = useId();
  async function copy() {
    try { await navigator.clipboard.writeText(RESET_PASSWORD_COMMAND); setCopied(true); setError(null); }
    catch { setError("The command could not be copied. Select it and copy it manually."); }
  }
  return <div className={styles.lostPassword}>
    <p className={styles.help}>{forgotLine(contact)}</p>
    <p className={styles.help}>
      <button type="button" className={styles.reveal} aria-expanded={open} aria-controls={open ? panel : undefined}
        onClick={() => setOpen(value => !value)}>Are you the admin? <ChevronIcon /></button>
    </p>
    {open && <div id={panel} className={styles.adminReset}>
      <p className={styles.help}>Run this where Dezfil is installed. It prints a link to choose a new password. Your maps and data stay.</p>
      <div className={styles.command}><code>{RESET_PASSWORD_COMMAND}</code>
        <Button onClick={() => void copy()}>{copied ? "Copied" : "Copy"}</Button></div>
      {error && <ErrorNote message={error} onDismiss={() => setError(null)} />}
      <p className={styles.help}>Installed another way? <a href={ADMIN_RECOVERY_URL} target="_blank" rel="noreferrer"
        className={styles.external}>See the steps <ExternalIcon /></a></p>
    </div>}
  </div>;
}
