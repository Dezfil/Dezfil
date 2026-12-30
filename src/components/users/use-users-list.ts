"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Account } from "@/lib/metadata/accounts";
import type { PendingDeletion, ReadablePendingDeletion } from "@/lib/auth/account-deletion-status";
import type { Async } from "../ui/AsyncState";
import { readExternalMode } from "../auth/external-mode";
import { asRequest, failureFacts, listIn } from "../read-failure";
import { accountRequest, failureMessage } from "../settings/api";
import { deletionUnknown, readDeletionStatus, type DeletionStatus } from "./deletion-client";

/** How often an unfinished deletion's status is read. */
export const DELETION_WATCH_MS = 3000;

export interface UsersList { users: Account[]; deletions: PendingDeletion[] }
interface Held extends UsersList { own: string; admin: boolean; external: boolean }

const unfinishedIn = (list: UsersList | null): ReadablePendingDeletion[] =>
  list?.deletions.filter((value): value is ReadablePendingDeletion => value.state !== "unreadable") ?? [];

/** The people an admin can still do something about: who is being deleted
 * stands on the list as a deletion alone. */
export function peopleIn(list: UsersList): Account[] {
  const leaving = new Set(unfinishedIn(list).map(value => value.account.id));
  return list.users.filter(user => !leaving.has(user.id));
}

/** Whether a person whom the page knew is deleted, as far as a list says: they
 * and their deletion are gone. A deletion that cannot be read may be theirs. */
export const isOver = (accountId: string, { users, deletions }: UsersList): boolean =>
  !users.some(user => user.id === accountId) && !deletions.some(value => value.state === "unreadable" || value.account.id === accountId);

/** What became of the deletions a page knew, by a list read after it learned
 * of them. One that is not on the list is over once the person is gone from it
 * too; where they still stand in it, it never began. */
export function endedDeletions(known: readonly ReadablePendingDeletion[], fresh: UsersList) {
  const left = known.filter(one => !fresh.deletions.some(value => value.id === one.id)
    // Another deletion of the same person: it speaks for them.
    && !unfinishedIn(fresh).some(value => value.account.id === one.account.id));
  const there = (one: ReadablePendingDeletion) => fresh.users.some(user => user.id === one.account.id);
  return { done: left.filter(one => !there(one)), neverBegan: left.filter(there) };
}

/** The app's own word that the reader is no admin; a proxy's 403 is not it. */
const saysNoAdmin = (cause: unknown): boolean => {
  const facts = failureFacts(cause);
  return facts?.status === 403 && facts.code === "forbidden";
};

/**
 * The people and the deletions the Users page shows, and what it learns of
 * them: by reading the list, by the page's own changes, and, while a deletion
 * is unfinished, by asking for its status every few seconds, a stuck one too,
 * since another admin may finish it. A deletion the server no longer knows is
 * read off the list again, and only the list says whether it is over. What
 * fails on the way says nothing: the next turn asks again.
 */
export function useUsersList(on: {
  /** The reader is no longer an admin. */
  onClosed: () => void;
  /** The page shows this list from now on, and these of the deletions it
   * knew before are over or never began. */
  onList: (list: UsersList, ended: ReturnType<typeof endedDeletions>) => void;
}) {
  const [data, setData] = useState<Held | null>(null);
  const [unread, setUnread] = useState<Extract<Async<never>, { status: "failed" }> | null>(null);
  // The running work a pending deletion waits for, as its last status said.
  const [waiting, setWaiting] = useState<ReadonlyMap<string, number>>(() => new Map());
  // What the page knows; `data` is what it draws.
  const held = useRef<Held | null>(null);
  // An answer asked for before the page's own last change, or before the list
  // that came last, tells an older state and is not taken.
  const changes = useRef(0), asked = useRef(0), taken = useRef(0), left = useRef(false);
  const tell = useRef(on);
  useEffect(() => { tell.current = on; });

  /** Every list the page shows, a read one and one it changed itself. */
  const show = useCallback((list: Held, ended: ReturnType<typeof endedDeletions> = { done: [], neverBegan: [] }) => {
    held.current = list; setData(list); tell.current.onList(list, ended);
  }, []);

  const read = useCallback(async () => {
    for (;;) {
      const turn = ++asked.current, before = changes.current;
      const list = accountRequest<unknown>("/api/users").then(body => ({ users: listIn<Account>(body, "users"), deletions: listIn<PendingDeletion>(body, "deletions") }));
      const [fresh, { own, admin, external }] = await Promise.all([asRequest("users", list), held.current ?? readAbout()]);
      if (left.current || turn < taken.current) return;
      if (before !== changes.current) continue;
      taken.current = turn;
      // The list may have been answered just before the reader's access went.
      if (!admin) { tell.current.onClosed(); return; }
      setUnread(null);
      show({ ...fresh, own, admin, external }, endedDeletions(unfinishedIn(held.current), fresh));
      return;
    }
  }, [show]);

  const missed = useCallback((cause: unknown, quietly: boolean) => {
    if (left.current) return;
    if (saysNoAdmin(cause)) tell.current.onClosed();
    else if (!quietly) setUnread({ status: "failed", error: failureMessage(cause), failure: failureFacts(cause) });
  }, []);
  useEffect(() => {
    left.current = false;
    read().catch(cause => missed(cause, false));
    return () => { left.current = true; };
  }, [read, missed]);
  /** Reads the list again. Quietly, its failure is not shown: the page has a
   * list, and something else to say. */
  const again = useCallback((quietly: boolean) => read().catch(cause => missed(cause, quietly)), [read, missed]);

  /** An account as the server answered it, in its place or as a new one. */
  const write = useCallback((account: Account) => {
    if (!held.current) return;
    const { users } = held.current;
    changes.current++;
    show({ ...held.current, users: users.some(user => user.id === account.id)
      ? users.map(user => user.id === account.id ? account : user) : [...users, account] });
  }, [show]);

  /** The server took a deletion in hand, or is through with it already. */
  const showDeleting = useCallback(async (one: Pick<ReadablePendingDeletion, "account" | "invited">, status: DeletionStatus) => {
    if (!held.current) return;
    const { deletions, users } = held.current;
    const entry: ReadablePendingDeletion = { ...one, id: status.id, state: status.state === "needs-retry" ? "needs-retry" : "pending" };
    changes.current++;
    const now = held.current = { ...held.current, users: users.filter(user => user.id !== one.account.id),
      deletions: deletions.some(value => value.id === status.id) ? deletions.map(value => value.id === status.id ? entry : value) : [...deletions, entry] };
    // One that is over is not shown as running first. Should the list not
    // come, it is, and the next turn asks again.
    if (status.state === "completed") await again(true);
    if (!left.current && held.current === now) show(now);
  }, [again, show]);

  const watched = unfinishedIn(data).map(value => value.id).join("\0");
  useEffect(() => {
    if (watched === "") return;
    let stopped = false, timer: ReturnType<typeof setTimeout>;
    const turn = async () => {
      const before = changes.current;
      const answers = await Promise.all(watched.split("\0").map(id => readDeletionStatus(id)
        .then(status => ({ id, status, cause: undefined }), (cause: unknown) => ({ id, status: undefined, cause }))));
      if (stopped) return;
      if (answers.some(({ cause }) => saysNoAdmin(cause))) { tell.current.onClosed(); return; }
      if (before === changes.current && held.current) {
        const states = new Map(answers.flatMap(({ id, status }) => status && status.state !== "completed" ? [[id, status.state] as const] : []));
        const moved = (value: PendingDeletion) => value.state !== "unreadable" && (states.get(value.id) ?? value.state) !== value.state;
        if (held.current.deletions.some(moved)) {
          held.current = { ...held.current, deletions: held.current.deletions.map(value =>
            value.state === "unreadable" ? value : { ...value, state: states.get(value.id) ?? value.state }) };
          setData(held.current);
        }
        setWaiting(current => {
          // A status that did not come leaves the count as it was.
          const counts = answers.map(({ id, status }) => [id, status ? status.admittedReads ?? 0 : current.get(id) ?? 0] as const);
          return counts.length === current.size && counts.every(([id, count]) => current.get(id) === count) ? current : new Map(counts);
        });
      }
      if (answers.some(({ cause, status }) => status?.state === "completed" || deletionUnknown(cause) || failureFacts(cause)?.code === "deletion_unreadable")) await again(true);
      if (!stopped) timer = setTimeout(() => void turn(), DELETION_WATCH_MS);
    };
    timer = setTimeout(() => void turn(), DELETION_WATCH_MS);
    return () => { stopped = true; clearTimeout(timer); };
  }, [watched, again]);

  return { data, unread, forgetUnread: useCallback(() => setUnread(null), []), pending: unfinishedIn(data), waiting, again, write, showDeleting };
}

/** Who reads, and whether people sign in at a service: neither changes while
 * the page is open. */
async function readAbout(): Promise<Pick<Held, "own" | "admin" | "external">> {
  const [{ account }, external] = await Promise.all([asRequest("account", accountRequest<{ account: Account }>("/api/account")), readExternalMode()]);
  return { own: account.id, admin: account.isAdmin, external };
}
