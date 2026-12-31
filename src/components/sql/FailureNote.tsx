"use client";

import { Fragment } from "react";
import { saidOf } from "@/lib/query/plain-engine";
import { Button } from "../ui/Button";
import { ErrorNote } from "../ui/ErrorNote";
import { nameToUse, type MissingTable, type Ran } from "./missing-table";
import { tableReference } from "./sql-draft";
import styles from "./SqlConsole.module.css";

/** A query that did not work, with what is needed to say why and to mend it. */
export interface RunFailure {
  code: string;
  message: string;
  /** The exact SQL that ran, and the editor's text it stood in. */
  ran: Ran;
  /** It was a selection, and ran alone. */
  selection: boolean;
  runId: number;
  /** Which table it could not read, where that can be told. */
  missing: MissingTable | null;
  /** Names a snippet left open that nobody wrote yet: it was not sent. */
  open?: string[];
}

/** What the server said, for who opens it. */
export const technicalDetail = ({ code, message }: Pick<RunFailure, "code" | "message">) => `${code}: ${saidOf(message).detail ?? message}`;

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

/** What is still to be written, before there is anything to send. */
function OpenWords({ names }: { names: string[] }) {
  return (
    <>
      The query still has{" "}
      {names.map((name, i) => (
        <Fragment key={name}>
          {i > 0 && (i === names.length - 1 ? " and " : ", ")}
          <code className={styles.sqlName}>{name}</code>
        </Fragment>
      ))}
      . Write {names.length === 1 ? "the name" : "the names"} from your data there, then run it.
    </>
  );
}

/** Why there is no result. A missing table is named, with the name that was
 * likely meant and a button that writes it; everything else has its sentence.
 * The database's own words stand behind it with the code. A sentence of the
 * app's own has nothing behind it: it would only stand there again.
 * `onUseName` is absent once the query was changed. */
export function FailureNote({ failure, onUseName, onDismiss }: { failure: RunFailure; onUseName?: () => void; onDismiss: () => void }) {
  const { missing, open } = failure;
  if (open) return <ErrorNote message={<OpenWords names={open} />} onDismiss={onDismiss} />;
  if (missing)
    return (
      <ErrorNote message={<MissingWords missing={missing} />} onDismiss={onDismiss}>
        {onUseName && nameToUse(missing) !== null && <Button onClick={onUseName}>Use that name</Button>}
      </ErrorNote>
    );
  const said = saidOf(failure.message);
  return <ErrorNote message={said.message} detail={said.detail && technicalDetail(failure)} onDismiss={onDismiss} />;
}
