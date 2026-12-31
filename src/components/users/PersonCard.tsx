"use client";
import type { ReactNode } from "react";
import styles from "./UsersScreen.module.css";

/** What a person's row says on a phone, where it is a card: the name and the
 * email in full, and how they stand under them. */
export function PersonCard({ face, name, own = false, email, children }: { face: ReactNode; name: string; own?: boolean; email: string; children: ReactNode }) {
  return <>
    {face}
    <span className={styles.who}>
      <span className={styles.whoName}><b>{name}</b>{own && <span className={styles.you}>You</span>}</span>
      <span className={styles.whoEmail}>{email}</span>
      {children}
    </span>
  </>;
}
