"use client";
import { useEffect, useState } from "react";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { readApiError } from "../api";
import { readAgain } from "../read-again";
import styles from "./EntryScreen.module.css";
import { DeadLink } from "./DeadLink";
import { EntryForm, type Entry } from "./EntryForm";
import { EntryStage } from "./EntryStage";
import { CHECKING_LINK, DEAD_LINK, deadLinkText, linkAccountText } from "./link-state";
import { StartSignIn } from "./StartSignIn";
import { useSignInLink } from "./use-sign-in-link";

type Mode = "setup" | "sign-in" | "redeem" | "external";

/** What a sign-in link opened on an instance with a sign-in service meets:
 * the server's own refusal of such a link, in its words. */
export const LINKS_UNAVAILABLE = "This instance signs people in through its sign-in service. Passwords and sign-in links are unavailable.";
const HEADINGS = { setup: "Create the first account", "sign-in": "Sign in", external: "Sign in", redeem: "Choose your password" };

export function EntryScreen({ mode, linkOpened = false }: { mode: Mode; linkOpened?: boolean }) {
  const [entry, setEntry] = useState<Entry | null>(null);
  const [unread, setUnread] = useState<string | null>(null);
  const setup = mode === "setup", redeem = mode === "redeem", external = mode === "external";
  const link = useSignInLink(redeem);
  const asking = redeem && link.shows === "asking", dead = redeem && link.shows === "dead";
  useEffect(() => {
    const controller = new AbortController();
    readAgain("/api/auth/entry", { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error(await readApiError(response));
      const info = await response.json() as Entry;
      if (mode === "setup" && !info.setupRequired) { window.location.replace("/sign-in"); return; }
      if (mode === "sign-in" && info.setupRequired) { window.location.replace("/setup"); return; }
      setEntry(info);
    }).catch(error => { if (!controller.signal.aborted) setUnread(error instanceof Error ? error.message : "This instance is unavailable. Try again."); });
    return () => controller.abort();
  }, [mode]);
  const instance = entry?.instanceName ?? (setup ? "A new instance" : null);
  const message = mode === "sign-in" || external ? entry?.signInMessage?.trim() : null;
  return <EntryStage instance={instance} subtitle={setup ? "Maps, data and SQL, one container." : "Maps, data and SQL on this instance."}>
      {/* What the question about a link found appears by itself, so it is said here. */}
      <div className={styles.heading} role={redeem ? "status" : undefined}>
        <h1 data-asking={asking || undefined}>{asking ? CHECKING_LINK : dead ? DEAD_LINK : HEADINGS[mode]}</h1>
        {setup && <p className={styles.help}>It becomes this instance&apos;s admin.</p>}
        {message && <p className={`${styles.help} ${styles.message}`}>{message}</p>}
        {redeem && link.shows === "form" && link.email && <p className={`${styles.help} ${styles.message}`}>{linkAccountText(link.email)}</p>}
        {dead && <p className={`${styles.help} ${styles.message}`}>{deadLinkText(entry ? entry.lostPasswordContact ?? null : unread ? null : undefined)}</p>}
      </div>
      {external && unread && <ErrorNote message={unread} />}
      {external && linkOpened && !unread && <ErrorNote message={LINKS_UNAVAILABLE} />}
      {external ? <StartSignIn label="Continue to sign in" /> : dead ? <DeadLink afterForm={link.afterForm} />
        : !asking && <EntryForm key={link.round} mode={mode} entry={entry} unread={unread} secret={link.secret} onDeadLink={link.refused} />}
  </EntryStage>;
}
