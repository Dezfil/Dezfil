"use client";
import { useEffect, useRef } from "react";
import styles from "./EntryScreen.module.css";
import { GO_TO_SIGN_IN } from "./link-state";

/** The way on from a sign-in link that does not work. It loads the page, so
 * that somebody signed in is sent on to the app. In the place of a form it
 * takes the focus that the form's button had. */
export function DeadLink({ afterForm }: { afterForm?: boolean }) {
  const link = useRef<HTMLAnchorElement>(null);
  useEffect(() => { if (afterForm) link.current?.focus(); }, [afterForm]);
  return <a ref={link} href="/sign-in" className={styles.toSignIn}>{GO_TO_SIGN_IN}</a>;
}
