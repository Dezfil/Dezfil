"use client";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { FieldLabel, TextInput } from "@/components/ui/Field";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { EyeIcon, EyeOffIcon } from "@/components/ui/icons";
import { readApiError, readApiFailure, type ApiErrorBody } from "../api";
import { readAgain } from "../read-again";
import styles from "./EntryScreen.module.css";
import { accountChanged } from "./private-state";
import { landingRoute } from "./entry-settings";
import { LostPassword } from "./LostPassword";
import { EntryStage } from "./EntryStage";
import { StartSignIn } from "./StartSignIn";
import { tooManyAttempts } from "./too-many-attempts";

type Mode = "setup" | "sign-in" | "redeem" | "external";

/** What a sign-in link opened on an instance with a sign-in service meets:
 * the server's own refusal of such a link, in its words. */
export const LINKS_UNAVAILABLE = "This instance signs people in through its sign-in service. Passwords and sign-in links are unavailable.";
/** The first account, when the server fails while making it. */
export const NOT_CREATED = "The account wasn't created. Try again. If it fails again, the server's log says why.";
interface Entry {
  instanceName: string | null; setupRequired: boolean; prefillName?: string;
  /** What an admin set for this screen: a message on the sign-in page, who
   * to ask about a lost password, and where people land once signed in. */
  signInMessage?: string | null; lostPasswordContact?: string | null; landingPage?: string | null;
  /** The fewest characters a password chosen here needs. */
  passwordMin?: number;
}
type Failure = ApiErrorBody["error"] & { retryAt?: string };
export function EntryScreen({ mode, linkOpened = false }: { mode: Mode; linkOpened?: boolean }) {
  const [entry, setEntry] = useState<Entry | null>(null);
  const [name, setName] = useState(""); const [email, setEmail] = useState("");
  const [password, setPassword] = useState(""); const [secret, setSecret] = useState("");
  const [shown, setShown] = useState(false); const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const setup = mode === "setup", redeem = mode === "redeem", external = mode === "external";
  useEffect(() => {
    const controller = new AbortController();
    readAgain("/api/auth/entry", { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error(await readApiError(response));
      const info = await response.json() as Entry;
      if (mode === "setup" && !info.setupRequired) { window.location.replace("/sign-in"); return; }
      if (mode === "sign-in" && info.setupRequired) { window.location.replace("/setup"); return; }
      if (mode === "redeem") setSecret(new URLSearchParams(window.location.hash.slice(1)).get("secret") ?? "");
      setEntry(info); if (mode === "setup") setName(info.prefillName ?? "");
    }).catch(error => { if (!controller.signal.aborted) setFailure(error instanceof Error ? error.message : "This instance is unavailable. Try again."); });
    return () => controller.abort();
  }, [mode]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setFailure(null);
    try {
      const endpoint = setup ? "/api/auth/setup" : redeem ? "/api/auth/redeem" : "/api/auth/sign-in";
      const body = setup ? { name, email, password } : redeem ? { secret, password } : { email, password };
      const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
      if (!response.ok) {
        const error: Failure = await readApiFailure(response);
        if (error.code === "setup_complete") { window.location.replace("/sign-in"); return; }
        // The account and its session are one step in the database: a failure the
        // server tells of leaves neither. Of an answer that is not its own nothing is known.
        if (setup && error.code === "internal" && !error.unread) throw new Error(NOT_CREATED);
        throw new Error(tooManyAttempts(response.headers, error) ?? error.message);
      }
      accountChanged();
      window.location.replace(new URL(landingRoute(entry?.landingPage), window.location.origin).href);
    } catch (error) { setFailure(error instanceof Error ? error.message : "This instance could not be reached. Try again."); }
    finally { setBusy(false); }
  }
  const missingLink = redeem && entry !== null && !secret;
  const rule = mode !== "sign-in" && typeof entry?.passwordMin === "number" ? `At least ${entry.passwordMin} characters.` : null;
  const instance = entry?.instanceName ?? (setup ? "A new instance" : null);
  const message = mode === "sign-in" || external ? entry?.signInMessage?.trim() : null;
  return <EntryStage instance={instance} subtitle={setup ? "Maps, data and SQL, one container." : "Maps, data and SQL on this instance."}>
      <div className={styles.heading}><h1>{setup ? "Create the first account" : redeem ? "Choose your password" : "Sign in"}</h1>
        {setup && <p className={styles.help}>It becomes this instance&apos;s admin.</p>}
        {message && <p className={`${styles.help} ${styles.message}`}>{message}</p>}
      </div>
      {(failure || missingLink) && <ErrorNote message={failure ?? "This sign-in link is unavailable. Ask an admin for a new one."} />}
      {external && linkOpened && !failure && <ErrorNote message={LINKS_UNAVAILABLE} />}
      {external ? <StartSignIn label="Continue to sign in" /> : <form className={styles.form} onSubmit={submit} noValidate>
        {setup && <label className={styles.field}><FieldLabel>Name</FieldLabel><TextInput tier="chrome" autoComplete="name" value={name} onChange={event => setName(event.target.value)} required disabled={busy || !entry} /></label>}
        {!redeem && <label className={styles.field}><FieldLabel>Email</FieldLabel><TextInput tier="chrome" type="email" autoComplete="email" placeholder="you@example.org" value={email} onChange={event => setEmail(event.target.value)} required disabled={busy || !entry} /></label>}
        <div className={styles.field}><FieldLabel htmlFor="entry-password">Password</FieldLabel>
          <div className={styles.password}><TextInput tier="chrome" id="entry-password" type={shown ? "text" : "password"} autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
            value={password} onChange={event => setPassword(event.target.value)} required disabled={busy || !entry || missingLink}
            aria-describedby={rule ? "password-rule" : undefined} />
            <IconButton action={shown ? "Hide password" : "Show password"} icon={shown ? <EyeOffIcon /> : <EyeIcon />} aria-pressed={shown} className={styles.eye} onClick={() => setShown(value => !value)} />
          </div>
          {rule && <p id="password-rule" className={styles.help}>{rule}</p>}
        </div>
        <Button type="submit" variant="primary" size="chrome" busy={busy} disabled={!entry || missingLink} className={styles.submit}>{setup ? "Create account" : redeem ? "Set password" : "Sign in"}</Button>
        {mode === "sign-in" && (entry || failure) && <LostPassword contact={entry?.lostPasswordContact} />}
      </form>}
  </EntryStage>;
}
