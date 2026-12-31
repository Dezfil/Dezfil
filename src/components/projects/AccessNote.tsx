import { PeopleIcon } from "../ui/icons";
import type { Phrase } from "./access-model";
import styles from "./AccessNote.module.css";

/** Who will see what is added, and who no longer will, with the names in
 * bold. Always there, so what appears in it is read aloud. */
export function AccessNote({ phrases, className }: { phrases: Phrase[]; className?: string }) {
  return (
    <div className={[styles.access, className].filter(Boolean).join(" ")} role="status" data-access>
      {phrases.length > 0 && (
        <p>
          <PeopleIcon />
          <span>
            {phrases.map((phrase, i) => (phrase.strong ? <b key={i}>{phrase.text}</b> : phrase.text))}
          </span>
        </p>
      )}
    </div>
  );
}
