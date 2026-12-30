import { Button } from "../ui/Button";
import { PublishedNotice } from "./PublishedNotice";
import styles from "./PublishedView.module.css";

/** What stands in the middle of a published page that failed, as in the app's
 * lists: the red sign, what happened, and another try. */
export function PublishedFailed({ title, line, onAgain }: { title: string; line?: string; onAgain: () => void }) {
  return (
    <PublishedNotice failed title={title} line={line}>
      <Button className={styles.noticeButton} onClick={onAgain}>Try again</Button>
    </PublishedNotice>
  );
}
