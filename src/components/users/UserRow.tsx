"use client";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { Account } from "@/lib/metadata/accounts";
import { Button } from "@/components/ui/Button";
import { StatusDot } from "@/components/ui/Status";
import { ChevronIcon } from "@/components/ui/icons";
import { Face } from "@/components/people/Face";
import { accountInitials } from "@/components/UserBadge";
import { isInvitation, questionOf, type AccessChange } from "./act-words";
import { PersonCard } from "./PersonCard";
import { PersonQuestion } from "./PersonQuestion";
import { SignInHandOver, signsInAtTheService, type HandOver } from "./SignInHandOver";
import { formatDay } from "../when";
import styles from "./UsersScreen.module.css";

export function UserRow({ account, own, open, busy, handOver, external = false, phone = false, problem = null, answer = null, arrived = false, onArrived, onToggle, onAccess, onReset, onRemovePicture, onDone, onDelete }: {
  account: Account; own: boolean; open: boolean; busy: boolean; handOver: HandOver | null;
  /** People sign in through a sign-in service: no password or link to offer. */
  external?: boolean;
  /** The row is a card, and asks in a window. */
  phone?: boolean;
  /** Why the server refused what was last asked of it on this page. */
  problem?: string | null;
  /** What came of the last act on the person, where it stands at their row. */
  answer?: { words: string; lines: ReactNode } | null;
  /** The person came into the list by what the admin just did: the row comes
   * into view, and takes the focus where nothing in it is next. */
  arrived?: boolean; onArrived?: () => void;
  onToggle: () => void; onAccess: (patch: AccessChange) => Promise<boolean>;
  onReset: () => Promise<boolean>; onRemovePicture: () => void; onDone: () => void; onDelete: () => void;
}) {
  const id = useId(), [confirm, setConfirm] = useState<"reset" | "deactivate" | null>(null), [refused, setRefused] = useState(false);
  const row = useRef<HTMLDivElement>(null), line = useRef<HTMLButtonElement>(null);
  const linked = handOver?.signInUrl !== undefined;
  useEffect(() => {
    if (!arrived) return;
    row.current?.scrollIntoView({ block: "nearest" });
    if (!linked) line.current?.focus();
    onArrived?.();
  }, [arrived, linked, onArrived]);
  const status = account.status === "active" ? "Active" : account.status === "invited" ? "Invited" : "Deactivated";
  const resetLabel = account.status === "invited" ? "New sign-in link" : "Reset password";
  // Another person's picture, taken away at once; the person sets a new one.
  const removePicture = account.pictureVersion
    ? <Button disabled={busy} onClick={onRemovePicture}>Remove picture</Button> : null;
  async function act() {
    const success = confirm === "reset" ? await onReset() : await onAccess({ status: "deactivated" });
    if (success) setConfirm(null);
    setRefused(!success);
  }
  function ask(what: "reset" | "deactivate" | null) { setConfirm(what); setRefused(false); }
  const question = confirm && questionOf(account, confirm), action = confirm === "reset" ? resetLabel : "Deactivate";
  const face = <Face person={account} className={styles.avatar} letters={accountInitials(account.name)} />;
  const role = account.isAdmin ? "Admin" : "Member", tone = account.status === "active" ? "live" : "quiet";
  const seen = account.lastSignInAt ? formatDay(account.lastSignInAt) : "Never";
  // The person never signed in, so only an invitation goes.
  const remove = <Button variant="danger" disabled={busy} onClick={onDelete}>{isInvitation(account) ? "Delete invitation" : "Delete account"}</Button>;
  return <div ref={row} className={styles.row} data-open={open || undefined} data-off={account.status === "deactivated" || undefined}>
    <button ref={line} className={phone ? styles.cardLine : styles.rowLine} type="button" aria-expanded={open} aria-controls={id} disabled={busy}
      onClick={() => { ask(null); onToggle(); }}>
      {phone ? <PersonCard face={face} name={account.name} own={own} email={account.email}><StatusDot state={`${role} · ${status}`} tone={tone} /></PersonCard> : <>
        <span className={styles.person}>{face}
          <span className={styles.identity}><b>{account.name}</b>{own && <span className={styles.you}>You</span>}</span></span>
        <span className={styles.email}>{account.email}</span><span className={styles.role}>{role}</span>
        <StatusDot state={status} tone={tone} />
        <span className={styles.seen}>{seen}</span>
      </>}
      <span className={styles.chevron}><ChevronIcon /></span>
    </button>
    {open && <div id={id} className={styles.expanded}>
      <p className={styles.facts}><span>Added <b>{formatDay(account.createdAt)}</b></span><span className={styles.sep}>·</span>
        {phone && <span>Last sign-in <b>{seen}</b></span>}
        <span>SQL name <span className={styles.sql}>{account.sqlName}</span></span></p>
      {external && account.status === "invited" && !handOver && <p className={styles.note}>{signsInAtTheService(account.email)}</p>}
      {handOver ? <SignInHandOver value={handOver} onDone={onDone} /> : own ? !external && <div className={styles.actions}>
        <Link href="/settings#password" className={styles.passwordLink}>Change password</Link>
      </div> : question && !phone ? <div className={styles.actions}>
        <p className={styles.note}>{question.words}</p>
        <Button variant={confirm === "reset" ? "primary" : "danger"} busy={busy} onClick={() => void act()}>{action}</Button>
        <Button variant="quiet" disabled={busy} onClick={() => ask(null)}>Cancel</Button>
      </div> : account.status === "deactivated" ? <div className={styles.actions}>
        <Button busy={busy} onClick={() => void onAccess({ status: "active" })}>Reactivate</Button>
        {removePicture}
        <span className={styles.grow} />
        <span className={styles.dangerZone}>{remove}</span>
      </div> : <div className={styles.actions}>
        {!external && <Button disabled={busy} onClick={() => ask("reset")}>{resetLabel}</Button>}
        <Button disabled={busy} onClick={() => void onAccess({ isAdmin: !account.isAdmin })}>{account.isAdmin ? "Remove admin" : "Make admin"}</Button>
        {removePicture}
        <span className={styles.grow} />
        <span className={styles.dangerZone}>
          <Button variant="danger" disabled={busy} onClick={() => ask("deactivate")}>Deactivate</Button>
          {account.status === "invited" && remove}
        </span>
      </div>}
    </div>}
    {open && question && phone && <PersonQuestion {...question} act={action} danger={confirm === "deactivate"} busy={busy} problem={refused ? problem : null}
      onAct={() => void act()} onClose={() => ask(null)} />}
    {answer && <RowAnswer words={answer.words}>{answer.lines}</RowAnswer>}
  </div>;
}

/** Stands under what was pressed, and comes into view with every new answer:
 * the row may have moved to another part of the list. */
function RowAnswer({ words, children }: { words: string; children: ReactNode }) {
  const at = useRef<HTMLDivElement>(null);
  useEffect(() => { at.current?.scrollIntoView({ block: "nearest" }); }, [words]);
  return <div ref={at} className={styles.answer} data-answer>{children}</div>;
}
