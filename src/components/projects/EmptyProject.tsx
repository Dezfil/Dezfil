import { IconFolder } from "../gallery-icons";
import type { PersonLabel } from "../sharing/people";
import { filledBy } from "./project-words";
import styles from "./EmptyHome.module.css";

/** The empty project for a reader who cannot add to it: its owner's plate,
 * with who fills it in place of the buttons. While the owner's account is
 * deactivated nobody does, and the note above says so. */
export function EmptyProject({ owner, ownerDeactivated }: { owner?: PersonLabel; ownerDeactivated: boolean }) {
  return (
    <div className={styles.plate} data-empty-plate="reader">
      <span className={styles.plateGlyph} aria-hidden>
        <IconFolder />
      </span>
      <b>This project is empty</b>
      {!ownerDeactivated && <p className={styles.filledBy}>{filledBy(owner)}</p>}
    </div>
  );
}
