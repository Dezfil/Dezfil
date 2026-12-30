"use client";
import Link from "next/link";
import { useEffect, useRef } from "react";
import gallery from "@/components/gallery.module.css";
import styles from "./UsersScreen.module.css";

/** What the Users page is for everyone but an admin. `takesFocus` where it
 * comes in the place of the list the reader was on. */
export function AdminsOnly({ takesFocus = false }: { takesFocus?: boolean }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (takesFocus) title.current?.focus(); }, [takesFocus]);
  return <div className={gallery.heading}>
    <div>
      <h1 ref={title} tabIndex={-1}>Users</h1>
      <p className={styles.note} role="alert">Only admins can see this page.</p>
    </div>
    <Link className={gallery.primary} href="/">Go to Home</Link>
  </div>;
}
