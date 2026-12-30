"use client";
import type { ReadablePendingDeletion } from "@/lib/auth/account-deletion-status";
import { Face } from "../people/Face";
import { Spinner } from "../Spinner";
import { StatusDot } from "../ui/Status";
import { accountInitials } from "../UserBadge";
import { rowWords } from "./deletion-words";
import styles from "./UsersScreen.module.css";

/** A person who is being deleted. The row does not open: nothing is left in
 * it, and what can be done about one that got stuck stands above the list. */
export function DeletingUserRow({ value: { account, state }, waiting }: { value: ReadablePendingDeletion; waiting: number }) {
  const words = rowWords(state, waiting);
  return <div className={styles.row} data-off data-deletion={state}>
    <div className={styles.rowLine}>
      {/* There is no picture to ask for any more: the letters stand alone. */}
      <span className={styles.person}><Face person={{ sqlName: "" }} className={styles.avatar} letters={accountInitials(account.name)} />
        <span className={styles.identity}><b title={account.name}>{account.name}</b></span></span>
      <span className={styles.email} title={account.email}>{account.email}</span><span className={styles.role}>{account.isAdmin ? "Admin" : "Member"}</span>
      {state === "needs-retry" ? <span className={styles.going}><StatusDot state={words} tone="danger" /></span>
        : <span className={styles.going}><Spinner size={11} /><span className={styles.goingWords} title={words}>{words}</span></span>}
    </div>
  </div>;
}
