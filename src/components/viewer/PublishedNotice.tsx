import { LogoMark } from "../LogoMark";
import styles from "./PublishedView.module.css";

/** The published splash with words in place of a map: the mark, a title and
 * one line. */
export function PublishedNotice({ title, line }: { title: string; line: string }) {
  return (
    <div className={styles.splash}>
      <LogoMark size={30} />
      <h1 className={styles.notfoundTitle}>{title}</h1>
      <p className={styles.notfoundText}>{line}</p>
    </div>
  );
}
