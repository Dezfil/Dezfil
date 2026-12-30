"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Account } from "@/lib/metadata/accounts";
import type { ReadablePendingDeletion } from "@/lib/auth/account-deletion-status";
import { ListHeading } from "@/components/ListHeading";
import { TransientNotice } from "@/components/TransientNotice";
import { IconSearch } from "@/components/gallery-icons";
import { FieldBox } from "../ui/Field";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { ListArea } from "@/components/ui/ListArea";
import { UsersIcon } from "@/components/ui/icons";
import { listShown } from "@/components/list-states";
import { Button } from "@/components/ui/Button";
import { useSearchShortcut } from "@/components/use-search-shortcut";
import { useTransientNotice, type NoticeAction } from "@/components/use-transient-notice";
import { useLimitMark } from "@/components/use-instance-rules";
import { accountRequest, failureMessage } from "@/components/settings/api";
import gallery from "@/components/gallery.module.css";
import { InviteUserRow } from "./InviteUserRow";
import { UserRow } from "./UserRow";
import { DeleteAccountDialog } from "./DeleteAccountDialog";
import { DeletingUserRow } from "./DeletingUserRow";
import { changeWords, invitedWords, isInvitation, pictureWords, stillSo, undoOf, type AccessChange } from "./act-words";
import { deletionUnknown, finishDeletion, type DeletionStatus } from "./deletion-client";
import { doneLine, neverBeganNote, runningLine, stuckNote, type Leaving } from "./deletion-words";
import { isOver, peopleIn, useUsersList } from "./use-users-list";
import type { HandOver } from "./SignInHandOver";
import styles from "./UsersScreen.module.css";

/** Once the reader is no longer an admin the whole page goes, with every name
 * and email it held. */
export function UsersScreen() {
  const [closed, setClosed] = useState(false);
  const close = useCallback(() => setClosed(true), []);
  return closed ? <AdminsOnly /> : <UsersOpen onClosed={close} />;
}

function AdminsOnly() {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus(); }, []);
  return <div className={gallery.heading}>
    <div>
      <h1 ref={title} tabIndex={-1}>Users</h1>
      <p className={styles.note} role="alert">Only admins can see this page.</p>
    </div>
    <Link className={gallery.primary} href="/">Go to Home</Link>
  </div>;
}

const leaving = ({ account, invited }: Pick<ReadablePendingDeletion, "account" | "invited">) => ({ name: account.name, invited });

function UsersOpen({ onClosed }: { onClosed: () => void }) {
  const [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const [query, setQuery] = useState(""), [inviting, setInviting] = useState(false), [open, setOpen] = useState<string | null>(null);
  const [handOver, setHandOver] = useState<HandOver | null>(null);
  const [deleting, setDeleting] = useState<Account | null>(null);
  // The person an invitation just brought into the list.
  const [arrived, setArrived] = useState<string | null>(null);
  const onArrived = useCallback(() => setArrived(null), []);
  // Whose deletion ended since the line about them was closed, or since
  // another act of the admin's was said.
  const [done, setDone] = useState<(Leaving & { id: string })[]>([]);
  const { notice, action, show } = useTransientNotice();
  // Whom the notice is about, and whether what it says of them still holds.
  const about = useRef<{ id: string; holds: (now: Account) => boolean } | null>(null);
  const focusSearch = useRef(false), finishing = useRef(false);
  const { data, unread, forgetUnread, pending, waiting, again, write, showDeleting } = useUsersList({
    onClosed,
    onList: (list, ended) => {
      const person = (id: string) => peopleIn(list).find(one => one.id === id), over = ended.done.map(one => ({ id: one.account.id, ...leaving(one) }));
      if (about.current) {
        const now = person(about.current.id);
        if (!now || !about.current.holds(now)) { about.current = null; show(null); }
      }
      // The deletion the window asks about has begun, or is over: its answer
      // got lost, or another admin was first. The lines above the list tell.
      if (deleting && !person(deleting.id)) {
        if (isOver(deleting.id, list) && !over.some(one => one.id === deleting.id)) over.push({ id: deleting.id, name: deleting.name, invited: isInvitation(deleting) });
        putAway();
      }
      // Two lists can come before the page is drawn again, and both tell.
      if (over.length > 0) setDone(current => [...current, ...over.filter(one => !current.some(said => said.id === one.id))]);
      if (ended.neverBegan.length > 0) setError(ended.neverBegan.map(one => neverBeganNote(leaving(one))).join(" "));
    },
  });
  const title = useRef<HTMLHeadingElement>(null);
  const search = useRef<HTMLInputElement>(null); useSearchShortcut(search);
  const [refusedInvitations, setRefusedInvitations] = useState(0);
  const limit = useLimitMark("people", data ? `${data.users.length} ${data.deletions.length} ${refusedInvitations}` : null);
  useEffect(() => {
    // Dialog cleanup has released inertness and its opener may now be gone.
    if (focusSearch.current && !deleting) { focusSearch.current = false; search.current?.focus(); }
  });
  function putAway() { setDeleting(null); setHandOver(null); setOpen(null); focusSearch.current = true; }
  function say(id: string, words: string, holds: (now: Account) => boolean, offers: NoticeAction | null = null) {
    about.current = { id, holds }; setDone([]); show(words, "ok", offers);
  }
  /** What the server refused may be old news to this page. */
  function refused(cause: unknown) { setError(failureMessage(cause)); void again(true); }
  async function takenInHand(one: Pick<ReadablePendingDeletion, "account" | "invited">, status: DeletionStatus) {
    setDone([]);
    await showDeleting(one, status);
    putAway();
  }
  async function finish(value: ReadablePendingDeletion) {
    if (finishing.current) return;
    finishing.current = true; setBusy(true); setError(null);
    try { await takenInHand(value, await finishDeletion(value.id)); }
    // Somebody else finished it meanwhile, and the list says so.
    catch (cause) { if (deletionUnknown(cause)) { focusSearch.current = true; await again(true); } else refused(cause); }
    finally { finishing.current = false; setBusy(false); }
  }
  async function change(id: string, patch: AccessChange, undoes = false) {
    setBusy(true); setError(null);
    try {
      const { account } = await accountRequest<{ account: Account }>(`/api/users/${encodeURIComponent(id)}`, "PATCH", patch);
      const back = undoes ? null : undoOf(patch);
      write(account);
      say(id, changeWords(account, patch), now => stillSo(now, account, patch), back && { label: "Undo", onAct: () => { show(null); focusSearch.current = true; void change(id, back, true); } });
      return true;
    } catch (cause) { refused(cause); return false; }
    finally { setBusy(false); }
  }
  async function removePicture(id: string) {
    setBusy(true); setError(null);
    try {
      const { account } = await accountRequest<{ account: Account }>(`/api/users/${encodeURIComponent(id)}/picture`, "DELETE");
      write(account); say(id, pictureWords(account), now => now.pictureVersion === undefined);
    } catch (cause) { refused(cause); }
    finally { setBusy(false); }
  }
  async function reset(id: string) {
    setBusy(true); setError(null);
    try {
      const issued = await accountRequest<HandOver>(`/api/users/${encodeURIComponent(id)}/sign-in-link`, "POST");
      write(issued.account); setHandOver(issued); return true;
    } catch (cause) { refused(cause); return false; }
    finally { setBusy(false); }
  }
  function invited(id: string) { setInviting(false); setQuery(""); setOpen(id); setArrived(id); }
  const matches = (user: { name: string; email: string }) => `${user.name} ${user.email}`.toLowerCase().includes(query.trim().toLowerCase());
  const unreadable = data?.deletions.filter(value => value.state === "unreadable") ?? [];
  const people = data ? peopleIn(data) : [];
  const shown = people.filter(matches), shownPending = pending.filter(value => matches(value.account));
  const active = shown.filter(user => user.status !== "deactivated"), deactivated = shown.filter(user => user.status === "deactivated");
  const place = listShown("users", {
    read: data ? { status: "ready", value: data } : unread ?? { status: "pending" },
    held: people.length + pending.length,
    left: shown.length + shownPending.length,
    query,
  });
  const note = error ?? (data ? unread?.error : null);
  const running = runningLine(pending.filter(value => value.state === "pending").map(leaving));
  function row(account: Account) {
    return <UserRow key={account.id} account={account} own={account.id === data?.own} open={open === account.id} busy={busy}
      handOver={handOver?.account.id === account.id ? handOver : null} external={data?.external} arrived={arrived === account.id} onArrived={onArrived}
      onToggle={() => { setOpen(open === account.id ? null : account.id); setHandOver(null); }}
      onAccess={patch => change(account.id, patch)} onReset={() => reset(account.id)} onRemovePicture={() => void removePicture(account.id)}
      onDone={() => setHandOver(null)} onDelete={() => setDeleting(account)} />;
  }
  return <div className={styles.screen}>
    <ListHeading title="Users" titleRef={title} line={null} mark={limit} action={{ label: "Invite", disabled: !data || busy || inviting,
      onClick: () => { setInviting(true); setOpen(null); setHandOver(null); } }} />
    {note && <ErrorNote message={note} onDismiss={() => { setError(null); forgetUnread(); }} />}
    {pending.filter(value => value.state === "needs-retry").map(value => <ErrorNote key={value.id} message={stuckNote(leaving(value))}>
      <Button disabled={busy} onClick={() => void finish(value)}>Finish deleting</Button>
    </ErrorNote>)}
    {unreadable.map(value => <ErrorNote key={value.id} message={`Deletion ${value.id} cannot be read.`} />)}
    {/* It follows from the list, so it stands after a reload too. */}
    {running && <div className={gallery.notice} role="status" data-deletions-running>{running}</div>}
    <TransientNotice notice={doneLine(done)} tone="ok" stays onDismiss={() => setDone([])} />
    <TransientNotice notice={notice} tone="ok" action={action} onDismiss={() => show(null)} />
    <div className={gallery.toolbar}><FieldBox as="label" className={gallery.search}><IconSearch /><input ref={search} aria-label="Search users"
      placeholder="Search users…" value={query} onChange={event => setQuery(event.target.value)} /><kbd>/</kbd></FieldBox></div>
    <ListArea shown={place} keep={inviting} icon={<UsersIcon />} title={title} search={search}
      onAgain={() => { forgetUnread(); void again(false); }} onClear={() => setQuery("")}>
    <div className={`${gallery.listCard} ${styles.ledger}`}>
      <div className={`${gallery.listHead} ${styles.columns}`} aria-hidden><span>Person</span><span>Email</span><span>Role</span><span>Status</span><span>Last sign-in</span><span /></div>
      {inviting && <InviteUserRow external={data?.external} onCancel={() => setInviting(false)}
        onRefused={() => { setRefusedInvitations(value => value + 1); void again(true); }}
        onCreated={issued => { write(issued.account); setHandOver(issued); invited(issued.account.id); say(issued.account.id, invitedWords(issued.account, issued.signInUrl !== undefined), now => now.status === "invited"); }}
        onReactivate={async id => { if (await change(id, { status: "active" })) invited(id); }} />}
      {active.map(row)}
      {deactivated.length > 0 && <div className={styles.group}>Deactivated · {deactivated.length}</div>}
      {deactivated.map(row)}
      {shownPending.length > 0 && <div className={styles.group}>Being deleted · {shownPending.length}</div>}
      {shownPending.map(value => <DeletingUserRow key={value.id} value={value} waiting={waiting.get(value.id) ?? 0} />)}
    </div>
    </ListArea>
    {deleting && <DeleteAccountDialog account={deleting} external={data?.external} onClose={() => setDeleting(null)} onRefused={() => again(true)}
      onDone={status => takenInHand({ account: deleting, invited: isInvitation(deleting) }, status)} />}
  </div>;
}
