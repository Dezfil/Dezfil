import type { ReactNode } from "react";
import { LogoMark } from "../LogoMark";
import { WarnIcon } from "../ui/icons";
import styles from "./PublishedView.module.css";

/** The published splash with words in place of a map: the mark, a title and
 * one line, and a button where one helps. One that failed has the warning
 * sign for the mark, and is said at once. */
export function PublishedNotice({ title, line, failed = false, children }: { title: string; line?: string; failed?: boolean; children?: ReactNode }) {
  const words = (
    <>
      <h1 className={styles.notfoundTitle}>{title}</h1>
      {line && <p className={styles.notfoundText}>{line}</p>}
    </>
  );
  return (
    <div className={styles.splash}>
      {failed ? <span className={styles.failedSign} aria-hidden><WarnIcon /></span> : <LogoMark size={30} />}
      {failed ? <div className={styles.failedWords} role="alert">{words}</div> : words}
      {children}
    </div>
  );
}
