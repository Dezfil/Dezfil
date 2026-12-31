"use client";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { FieldLabel, TextInput } from "@/components/ui/Field";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { EyeIcon, EyeOffIcon } from "@/components/ui/icons";
import { readApiFailure, type ApiErrorBody } from "../api";
import styles from "./EntryScreen.module.css";
import { askedPage } from "@/lib/auth/asked-page";
import { accountChanged } from "./private-state";
import { landingRoute } from "./entry-settings";
import { LostPassword } from "./LostPassword";
import { tooManyAttempts } from "./too-many-attempts";

/** The first account, when the server fails while making it. */
export const NOT_CREATED = "The account wasn't created. Try again. If it fails again, the server's log says why.";
export interface Entry {
  instanceName: string | null; setupRequired: boolean; prefillName?: string;
  /** What an admin set for this screen: a message on the sign-in page, who
   * to ask about a lost password, and where people land once signed in who
   * asked for no page before. */
  signInMessage?: string | null; lostPasswordContact?: string | null; landingPage?: string | null;
  /** The fewest characters a password chosen here needs. */
  passwordMin?: number;
}
type Failure = ApiErrorBody["error"] & { retryAt?: string };

/** What a sign-in still needs before it is sent, or null. Asked here, because
 * the server's answer to an empty field is the one to a wrong password: it
 * tells nobody which of the two it was. */
function stillEmpty(email: string, password: string): string | null {
  const asked = [email.trim() ? null : "your email", password ? null : "your password"].filter(Boolean);
  return asked.length ? `Enter ${asked.join(" and ")}.` : null;
}

/** The form of an entry screen: the first account, a sign-in, or the password
 * that a sign-in link lets somebody choose. A refused link is the screen's to
 * tell; everything else is said above the fields. */
export function EntryForm({ mode, entry, unread, secret, onDeadLink }: {
  mode: "setup" | "sign-in" | "redeem"; entry: Entry | null;
  /** Why the entry could not be read, which leaves the form closed. */
  unread: string | null; secret: string; onDeadLink: () => void;
}) {
  const [typedName, setName] = useState<string | null>(null); const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [shown, setShown] = useState(false); const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const setup = mode === "setup", redeem = mode === "redeem";
  const name = typedName ?? entry?.prefillName ?? "";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const missing = mode === "sign-in" ? stillEmpty(email, password) : null;
    if (missing) { setFailure(missing); return; }
    setBusy(true); setFailure(null);
    try {
      const endpoint = setup ? "/api/auth/setup" : redeem ? "/api/auth/redeem" : "/api/auth/sign-in";
      const body = setup ? { name, email, password } : redeem ? { secret, password } : { email, password };
      const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
      if (!response.ok) {
        const error: Failure = await readApiFailure(response);
        if (error.code === "setup_complete") { window.location.replace("/sign-in"); return; }
        if (redeem && error.code === "invalid_link") { onDeadLink(); return; }
        // The account and its session are one step in the database: a failure the
        // server tells of leaves neither. Of an answer that is not its own nothing is known.
        if (setup && error.code === "internal" && !error.unread) throw new Error(NOT_CREATED);
        throw new Error(tooManyAttempts(response.headers, error) ?? error.message);
      }
      accountChanged();
      const { origin, search, hash } = window.location;
      const asked = mode === "sign-in" ? askedPage(search, origin) : null;
      const target = new URL(asked ?? landingRoute(entry?.landingPage), origin);
      // The browser keeps what stood behind the page's "#" on the way here. Set
      // as the fragment, it can change nothing else of the address.
      if (asked !== null) target.hash = hash;
      window.location.replace(target.href);
    } catch (error) { setFailure(error instanceof Error ? error.message : "This instance could not be reached. Try again."); }
    finally { setBusy(false); }
  }
  const told = failure ?? unread;
  const rule = mode !== "sign-in" && typeof entry?.passwordMin === "number" ? `At least ${entry.passwordMin} characters.` : null;
  return <>
    {told && <ErrorNote message={told} />}
    <form className={styles.form} onSubmit={submit} noValidate>
      {setup && <label className={styles.field}><FieldLabel>Name</FieldLabel><TextInput tier="chrome" autoComplete="name" value={name} onChange={event => setName(event.target.value)} required disabled={busy || !entry} /></label>}
      {!redeem && <label className={styles.field}><FieldLabel>Email</FieldLabel><TextInput tier="chrome" type="email" autoComplete="email" placeholder="you@example.org" value={email} onChange={event => setEmail(event.target.value)} required disabled={busy || !entry} /></label>}
      <div className={styles.field}><FieldLabel htmlFor="entry-password">Password</FieldLabel>
        <div className={styles.password}><TextInput tier="chrome" id="entry-password" type={shown ? "text" : "password"} autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
          value={password} onChange={event => setPassword(event.target.value)} required disabled={busy || !entry}
          aria-describedby={rule ? "password-rule" : undefined} />
          <IconButton action={shown ? "Hide password" : "Show password"} icon={shown ? <EyeOffIcon /> : <EyeIcon />} aria-pressed={shown} className={styles.eye} onClick={() => setShown(value => !value)} />
        </div>
        {rule && <p id="password-rule" className={styles.help}>{rule}</p>}
      </div>
      <Button type="submit" variant="primary" size="chrome" busy={busy} disabled={!entry} className={styles.submit}>{setup ? "Create account" : redeem ? "Set password" : "Sign in"}</Button>
      {mode === "sign-in" && (entry || told) && <LostPassword contact={entry?.lostPasswordContact} />}
    </form>
  </>;
}
