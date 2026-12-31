"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Account } from "@/lib/metadata/accounts";
import type { ReadablePendingDeletion } from "@/lib/auth/account-deletion-status";
import { ListHeading } from "@/components/ListHeading";
import { TransientNotice } from "@/components/TransientNotice";
import { IconSearch } from "@/components/gallery-icons";
import { BoxInput, FieldBox } from "../ui/Field";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { ListArea } from "@/components/ui/ListArea";
import { UsersIcon } from "@/components/ui/icons";
import { listShown } from "@/components/list-states";
import { Button } from "@/components/ui/Button";
import { useSearchShortcut } from "@/components/use-search-shortcut";
import { useTransientNotice, type NoticeAction } from "@/components/use-transient-notice";
import { useLimitMark } from "@/components/use-instance-rules";
import { accountRequest, failureMessage } from "@/components/settings/api";
import { usePhonePage } from "@/components/phone/phone-page";
import gallery from "@/components/gallery.module.css";
import { AdminsOnly } from "./AdminsOnly";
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
  return closed ? <AdminsOnly takesFocus /> : <UsersOpen onClosed={close} />;
}

const leaving = ({ account, invited }: Pick<ReadablePendingDeletion, "account" | "invited">) => ({ name: account.name, invited });

function UsersOpen({ onClosed }: { onClosed: () => void }) {
  const [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const [query, setQuery] = useState(""), [inviting, setInviting] = useState(false), [open, setOpen] = useState<string | null>(null);
  // A link is shown once and cannot be asked for again, so each stays with
  // its person until it is put away, whoever's row is opened meanwhile.
  const [handOvers, setHandOvers] = useState<ReadonlyMap<string, HandOver>>(() => new Map());
  const handOver = (issued: HandOver) => setHandOvers(now => new Map(now).set(issued.account.id, issued));
  const putLinkAway = (id: string) => setHandOvers(now => new Map([...now].filter(([of]) => of !== id)));
  // One that only says there is no link is over with the next row opened.
  const keepLinks = () => setHandOvers(now => new Map([...now].filter(([, issued]) => issued.signInUrl !== undefined)));
  const [deleting, setDeleting] = useState<Account | null>(null);
  // The person an invitation just brought into the list.
  const [arrived, setArrived] = useState<string | null>(null);
  const onArrived = useCallback(() => setArrived(null), []);
  // Whose deletion ended since the line about them was closed, or since
  // another act of the admin's was said or refused.
  const [done, setDone] = useState<(Leaving & { id: string })[]>([]);
  const { notice, action, show } = useTransientNotice();
  // Whom the notice is about, and whether what it says of them still holds.
  const about = useRef<{ id: string; holds: (now: Account) => boolean } | null>(null);
  // At whose card a phone says it, and why the server refused something.
  const [noticeAt, setNoticeAt] = useState<string | null>(null), [errorAt, setErrorAt] = useState<string | null>(null);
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
        putAway(deleting.id);
      }
      // Two lists can come before the page is drawn again, and both tell.
      if (over.length > 0) setDone(current => [...current, ...over.filter(one => !current.some(said => said.id === one.id))]);
      if (ended.neverBegan.length > 0) wrong(ended.neverBegan.map(one => neverBeganNote(leaving(one))).join(" "));
    },
  });
  // On a phone the table is a card per person.
  const phone = usePhonePage("beside") !== null;
  const title = useRef<HTMLHeadingElement>(null);
  const search = useRef<HTMLInputElement>(null); useSearchShortcut(search);
  const [refusedInvitations, setRefusedInvitations] = useState(0);
  const limit = useLimitMark("people", data ? `${data.users.length} ${data.deletions.length} ${refusedInvitations}` : null);
  useEffect(() => {
    // Dialog cleanup has released inertness and its opener may now be gone.
    if (focusSearch.current && !deleting) { focusSearch.current = false; search.current?.focus(); }
  });
  function putAway(id: string) { setDeleting(null); putLinkAway(id); setOpen(null); focusSearch.current = true; }
  function say(id: string, words: string, holds: (now: Account) => boolean, offers: NoticeAction | null = null) {
    about.current = { id, holds }; setNoticeAt(id); setDone([]); show(words, "ok", offers);
  }
  function wrong(words: string, id: string | null = null) { setErrorAt(id); setError(words); }
  /** What went well before says nothing beside a refusal: both would seem to
   * be about the last act. Its Undo is in the person's row too. */
  function unsay() { about.current = null; setDone([]); show(null); }
  /** What the server refused may be old news to this page. */
  function refused(cause: unknown, id: string | null = null) { unsay(); wrong(failureMessage(cause), id); void again(true); }
  async function takenInHand(one: Pick<ReadablePendingDeletion, "account" | "invited">, status: DeletionStatus) {
    setDone([]);
    await showDeleting(one, status);
    putAway(one.account.id);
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
      say(id, changeWords(account, patch), now => stillSo(now, account, patch), back && { label: "Undo", onAct: () => { show(null); focusSearch.current = !phone; void change(id, back, true); } });
      return true;
    } catch (cause) { refused(cause, id); return false; }
    // Undo is gone with its line. On a phone the person's card is next, where
    // the answer stands: the search would open the keyboard, far above it.
    finally { setBusy(false); if (undoes && phone) setArrived(id); }
  }
  async function removePicture(id: string) {
    setBusy(true); setError(null);
    try {
      const { account } = await accountRequest<{ account: Account }>(`/api/users/${encodeURIComponent(id)}/picture`, "DELETE");
      write(account); say(id, pictureWords(account), now => now.pictureVersion === undefined);
    } catch (cause) { refused(cause, id); }
    finally { setBusy(false); }
  }
  async function reset(id: string) {
    setBusy(true); setError(null);
    try {
      const issued = await accountRequest<HandOver>(`/api/users/${encodeURIComponent(id)}/sign-in-link`, "POST");
      write(issued.account); handOver(issued); return true;
    } catch (cause) { refused(cause, id); return false; }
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
  // On a phone an act's answer stands at the person's card: the page's top is
  // out of sight from there.
  const atCard = (id: string | null) => phone && shown.some(user => user.id === id);
  const errorNote = error && <ErrorNote message={error} onDismiss={() => { setError(null); forgetUnread(); }} />;
  const noticeLine = <TransientNotice notice={notice} tone="ok" action={action} onDismiss={() => show(null)} />;
  function answerAt(id: string) {
    const refusal = errorAt === id && error, said = noticeAt === id && notice;
    return atCard(id) && (refusal || said) ? { words: `${refusal} ${said}`, lines: <>{refusal && errorNote}{said && noticeLine}</> } : null;
  }
  const note = data ? unread?.error : null;
  const running = runningLine(pending.filter(value => value.state === "pending").map(leaving));
  function row(account: Account) {
    return <UserRow key={account.id} account={account} own={account.id === data?.own} open={open === account.id} busy={busy}
      handOver={handOvers.get(account.id) ?? null} external={data?.external} phone={phone} problem={error} arrived={arrived === account.id} onArrived={onArrived}
      answer={answerAt(account.id)} onToggle={() => { setOpen(open === account.id ? null : account.id); keepLinks(); }}
      onAccess={patch => change(account.id, patch)} onReset={() => reset(account.id)} onRemovePicture={() => void removePicture(account.id)}
      onDone={() => { putLinkAway(account.id); if (notice === invitedWords(account, true)) show(null); }} onDelete={() => setDeleting(account)} />;
  }
  return <div className={styles.screen}>
    <ListHeading title="Users" titleRef={title} line={null} mark={limit} action={{ label: "Invite", disabled: !data || busy || inviting,
      onClick: () => { setInviting(true); setOpen(null); keepLinks(); } }} />
    {error ? !atCard(errorAt) && errorNote : note && <ErrorNote message={note} onDismiss={forgetUnread} />}
    {pending.filter(value => value.state === "needs-retry").map(value => <ErrorNote key={value.id} message={stuckNote(leaving(value))}>
      <Button disabled={busy} onClick={() => void finish(value)}>Finish deleting</Button>
    </ErrorNote>)}
    {unreadable.map(value => <ErrorNote key={value.id} message={`Deletion ${value.id} cannot be read.`} />)}
    {/* It follows from the list, so it stands after a reload too. */}
    {running && <div className={gallery.notice} role="status" data-deletions-running>{running}</div>}
    <TransientNotice notice={doneLine(done)} tone="ok" stays onDismiss={() => setDone([])} />
    {!atCard(noticeAt) && noticeLine}
    <div className={gallery.toolbar}><FieldBox as="label" className={gallery.search}><IconSearch /><BoxInput ref={search} accepted="" aria-label="Search users"
      placeholder="Search users…" value={query} onChange={event => setQuery(event.target.value)} /><kbd>/</kbd></FieldBox></div>
    <ListArea shown={place} keep={inviting} icon={<UsersIcon />} title={title} search={search}
      onAgain={() => { forgetUnread(); void again(false); }} onClear={() => setQuery("")}>
    <div className={`${gallery.listCard} ${styles.ledger}`}>
      {!phone && <div className={`${gallery.listHead} ${styles.columns}`} aria-hidden><span>Person</span><span>Email</span><span>Role</span><span>Status</span><span>Last sign-in</span><span /></div>}
      {inviting && <InviteUserRow external={data?.external} onCancel={() => setInviting(false)}
        onRefused={() => { unsay(); setRefusedInvitations(value => value + 1); void again(true); }}
        onCreated={issued => { write(issued.account); handOver(issued); invited(issued.account.id); say(issued.account.id, invitedWords(issued.account, issued.signInUrl !== undefined), now => now.status === "invited"); }}
        onReactivate={async id => { if (await change(id, { status: "active" })) invited(id); }} />}
      {active.map(row)}
      {deactivated.length > 0 && <div className={styles.group}>Deactivated · {deactivated.length}</div>}
      {deactivated.map(row)}
      {shownPending.length > 0 && <div className={styles.group}>Being deleted · {shownPending.length}</div>}
      {shownPending.map(value => <DeletingUserRow key={value.id} value={value} waiting={waiting.get(value.id) ?? 0} phone={phone} />)}
    </div>
    </ListArea>
    {deleting && <DeleteAccountDialog account={deleting} external={data?.external} onClose={() => setDeleting(null)} onRefused={() => again(true)}
      onDone={status => takenInHand({ account: deleting, invited: isInvitation(deleting) }, status)} />}
  </div>;
}
