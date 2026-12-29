import type { PersonLabel, ProjectRole } from "../sharing/people";
import { LockIcon } from "../ui/icons";
import { readOnlyWords } from "./project-words";
import styles from "./ProjectHome.module.css";

/** Under a project's facts while its owner's account is deactivated: the
 * reader keeps their role, but the buttons to add are gone, so the page says
 * why. */
export function ReadOnlyNote({ owner, role }: { owner?: PersonLabel; role: ProjectRole }) {
  const words = readOnlyWords(owner, role);
  return (
    <p className={styles.readOnly} data-project-read-only>
      <LockIcon />
      <span>
        <b>{words.title}</b> {words.text}
      </span>
    </p>
  );
}
