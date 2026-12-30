"use client";

import { Button } from "../ui/Button";
import { EngineWords } from "../ui/EngineWords";
import { ErrorNote } from "../ui/ErrorNote";
import { nameToUse, type MissingTable } from "./missing-table";
import { tableReference } from "./sql-draft";
import styles from "./SqlConsole.module.css";

/** A query that did not work, with what is needed to say why and to mend it. */
export interface RunFailure {
  code: string;
  message: string;
  /** The exact SQL that ran, and where it stood in the editor. */
  sql: string;
  from: number;
  /** It was a selection, and ran alone. */
  selection: boolean;
  runId: number;
  /** Which table it could not read, where that can be told. */
  missing: MissingTable | null;
}

/** What the server said, for who opens it. */
export const technicalDetail = ({ code, message }: Pick<RunFailure, "code" | "message">) => `${code}: ${message}`;

/** The missing table, in the words of the list on the left. */
function MissingWords({ missing }: { missing: MissingTable }) {
  const typed = <code className={styles.sqlName}>{missing.written}</code>;
  if (missing.is === "unread")
    return <>The table {typed} could not be read. It may be gone, no longer shared with you, or its file may be damaged.</>;
  const name = (of: string) => <code className={styles.sqlName}>{tableReference(of)}</code>;
  return (
    <>
      There is no table called {typed} in your Sources.{" "}
      {missing.is === "close" ? (
        <>Did you mean {name(missing.names[0])}{missing.names.length > 1 && <> or {name(missing.names[1])}</>}?</>
      ) : missing.is === "theirs" ? (
        <>{missing.owner} has one: in SQL it is {name(missing.name)}.</>
      ) : missing.is === "several" ? (
        <>Several people have one. Write whose you mean, like {name(missing.example)}.</>
      ) : (
        "Check the name there."
      )}
    </>
  );
}

/** Why there is no result. A missing table is named, with the name that was
 * likely meant and a button that writes it; everything else has its code and
 * its words. `onUseName` is absent once the query was changed. */
export function FailureNote({ failure, onUseName, onDismiss }: { failure: RunFailure; onUseName?: () => void; onDismiss: () => void }) {
  const { missing } = failure;
  if (missing)
    return (
      <ErrorNote message={<MissingWords missing={missing} />} detail={technicalDetail(failure)} onDismiss={onDismiss}>
        {onUseName && nameToUse(missing) !== null && <Button onClick={onUseName}>Use that name</Button>}
      </ErrorNote>
    );
  return (
    <ErrorNote
      message={
        <>
          <span className={styles.errorCode}>{failure.code}</span>
          <EngineWords text={failure.message} />
        </>
      }
      onDismiss={onDismiss}
    />
  );
}
