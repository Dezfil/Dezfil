"use client";
import { useEffect, useId, useRef, useState } from "react";
import type { Account } from "@/lib/metadata/accounts";
import { firstName } from "@/lib/first-name";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { ErrorNote } from "../ui/ErrorNote";
import { FieldLabel, TextInput } from "../ui/Field";
import { failureFacts } from "../read-failure";
import { failureMessage } from "../settings/api";
import { isInvitation } from "./act-words";
import { deleteAccount, readDeletionPreview, type DeletionPreview, type DeletionStatus } from "./deletion-client";
import { keepWords, linksThatEnd, ownsNothing, speaksOfInvitation, whatGoes, whoLosesAccess } from "./delete-window-words";
import { DeletionTotals } from "./DeletionTotals";
import home from "../projects/ProjectHome.module.css";
import styles from "./DeleteAccountDialog.module.css";

/** Has the page look how the person stands. A plain refusal is shown at once;
 * where the server did not say no, the deletion may run all the same, and
 * nothing is offered before the page has looked. */
async function looked(cause: unknown, look?: () => void | Promise<void>): Promise<void> {
  const looking = look?.(), status = failureFacts(cause)?.status ?? 0;
  if (status < 400 || status >= 500) await looking;
}

export function DeleteAccountDialog({ account, external = false, onClose, onDone, onRefused }: {
  account: Pick<Account, "id" | "name" | "status" | "lastSignInAt">;
  /** People sign in through a sign-in service: an invitation has no link. */
  external?: boolean;
  onClose: () => void;
  /** The server has the deletion. The window stays busy until this is done. */
  onDone: (status: DeletionStatus) => void | Promise<void>;
  /** The server refused to say what goes, or to delete it, or did not answer.
   * Done once the page knows how the person stands; it closes the window when
   * their deletion runs or is over. */
  onRefused?: () => void | Promise<void>;
}) {
  const [preview, setPreview] = useState<DeletionPreview | null>(null), [attempt, setAttempt] = useState(0);
  const [email, setEmail] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false), done = useRef(onDone), refused = useRef(onRefused);
  const question = useId(), facts = useId();
  useEffect(() => { done.current = onDone; refused.current = onRefused; }, [onDone, onRefused]);
  useEffect(() => {
    let cancelled = false;
    readDeletionPreview(account.id).then(value => {
      if (cancelled) return;
      if ("state" in value) void done.current(value); else setPreview(value);
    }).catch(async cause => { if (!cancelled) { await looked(cause, refused.current); if (!cancelled) setError(failureMessage(cause)); } });
    return () => { cancelled = true; };
  }, [account.id, attempt]);
  const armed = !!preview && (preview.invited || email === preview.account.email);
  const invitation = speaksOfInvitation(isInvitation(account), preview), deactivated = account.status === "deactivated";
  const losing = preview && !ownsNothing(preview) ? preview : null;
  const who = losing && whoLosesAccess(losing), links = losing && linksThatEnd(losing.totals);
  const act = invitation ? "Delete invitation" : "Delete account";
  async function submit() {
    if (!armed || !preview || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(null);
    try { await onDone(await deleteAccount(preview, email)); }
    catch (cause) {
      // A lost response may already have accepted deletion. The page's list
      // and a fresh preview resolve that state without blindly resubmitting a
      // destructive act.
      await looked(cause, onRefused);
      setPreview(null); setEmail(""); setError(failureMessage(cause));
    } finally { inFlight.current = false; setBusy(false); }
  }
  return <Dialog label={act} describedBy={question} className={home.dialog} onClose={() => { if (!inFlight.current) onClose(); }}>
    <div className={home.dialogHead}>
      <strong id={question}>Delete {account.name}’s {invitation ? "invitation" : "account"}?</strong>
      <small aria-live="polite">{preview ? whatGoes(preview, external) : error ? null : `Checking what ${firstName(account.name)} owns…`}</small>
    </div>
    <div className={styles.body}>
      <div id={facts} className={styles.facts} aria-live="polite">
        {losing && <>
          <DeletionTotals totals={losing.totals} />
          {who && <p><b>{who.who}</b>{who.rest}</p>}
          {links && <p>{links}</p>}
          <p>{keepWords(deactivated)}</p>
        </>}
      </div>
      {preview && !preview.invited && <label className={styles.field}><FieldLabel><span>Type <b>{preview.account.email}</b> to confirm</span></FieldLabel>
        <TextInput aria-label="The account's email" aria-describedby={facts} autoComplete="off" spellCheck={false} value={email}
          disabled={busy} onChange={event => setEmail(event.target.value)} /></label>}
      {error && <ErrorNote message={error} retryLabel="Review again" onRetry={() => {
        setPreview(null); setEmail(""); setError(null); setAttempt(value => value + 1);
      }} />}
    </div>
    <div className={home.dialogFoot}>
      <Button variant="quiet" disabled={busy} onClick={onClose}>{invitation || !deactivated ? "Cancel" : "Keep deactivated"}</Button>
      <Button variant="danger" disabled={!armed} busy={busy} onClick={() => void submit()}>{act}</Button>
    </div>
  </Dialog>;
}
