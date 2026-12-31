"use client";
import { useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Checkbox, fieldError, FieldMessage, TextInput } from "@/components/ui/Field";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { failureMessage } from "@/components/settings/api";
import { readApiFailure } from "../api";
import { PERSON_NAME_LIMIT, tooLong } from "../name-limit";
import type { HandOver } from "./SignInHandOver";
import styles from "./UsersScreen.module.css";

export function InviteUserRow({ external = false, onCreated, onCancel, onReactivate, onRefused }: {
  /** People sign in through a sign-in service: no link comes next. */
  external?: boolean;
  onCreated: (value: HandOver) => void; onCancel: () => void; onReactivate: (id: string) => Promise<void>;
  /** The server refused the invitation, so what the page knows of the count may be behind. */
  onRefused?: () => void;
}) {
  const [name, setName] = useState(""), [email, setEmail] = useState(""), [admin, setAdmin] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const admins = useId(), longId = useId();
  const nameField = useRef<HTMLInputElement>(null);
  const long = tooLong(name, PERSON_NAME_LIMIT);
  const [reactivateId, setReactivateId] = useState<string | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (long) { nameField.current?.focus(); return; }
    setBusy(true); setError(null); setReactivateId(null);
    try {
      const response = await fetch("/api/users", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, email, isAdmin: admin }), cache: "no-store" });
      if (!response.ok) {
        const refusal: { message: string; canReactivate?: boolean; accountId?: string } = await readApiFailure(response);
        if (refusal.canReactivate === true && typeof refusal.accountId === "string") setReactivateId(refusal.accountId);
        onRefused?.();
        throw new Error(refusal.message);
      }
      onCreated(await response.json() as HandOver);
    } catch (error) { setError(failureMessage(error)); }
    finally { setBusy(false); }
  }
  async function reactivate() {
    setBusy(true);
    try { await onReactivate(reactivateId!); }
    catch (error) { setError(failureMessage(error)); }
    finally { setBusy(false); }
  }
  return <div className={styles.invitation}>
    <form className={styles.newRow} onSubmit={submit} aria-label="Invite user">
      <TextInput ref={nameField} aria-label="Name" placeholder="Name" autoComplete="off" value={name} {...fieldError(long, longId)} required disabled={busy} onChange={event => setName(event.target.value)} autoFocus />
      <TextInput aria-label="Email" type="email" placeholder="Email" autoComplete="off" value={email} required disabled={busy}
        onChange={event => { setEmail(event.target.value); setReactivateId(null); setError(null); }} />
      <Checkbox label="Admin" checked={admin} disabled={busy} aria-describedby={admin ? admins : undefined} onChange={event => setAdmin(event.target.checked)} />
      <div className={styles.newActions}><Button variant="quiet" disabled={busy} onClick={onCancel}>Cancel</Button>
        <Button variant="primary" type="submit" busy={busy} disabled={!name.trim() || !email.trim()}>Create account</Button></div>
    </form>
    <div className={styles.notes}>
      <FieldMessage id={longId} polite className={styles.nameLong}>{long}</FieldMessage>
      <p className={styles.note}>Dezfil sends no email. {external ? "They sign in at the sign-in service with this email address." : "Next you get a sign-in link to pass on yourself."}</p>
      {admin && <p id={admins} className={styles.note}>Admins manage people and this instance’s settings. Like everyone, they see only their own work and what is shared with them.</p>}
    </div>
    {error && <div className={styles.invitationError}><ErrorNote message={error} onDismiss={() => { setError(null); setReactivateId(null); }} />
      {reactivateId && <Button busy={busy} onClick={() => void reactivate()}>Reactivate existing account</Button>}
    </div>}
  </div>;
}
