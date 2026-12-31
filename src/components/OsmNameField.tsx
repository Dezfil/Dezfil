"use client";

import { useEffect, useMemo, useState } from "react";
import { osmTableNames } from "@/lib/osm/table-names";
import { readTables } from "./api";
import { useSignedInSqlName } from "./sharing/signed-in";
import { ownedByOther } from "./sharing/people";
import { FieldLabel, TextInput } from "./ui/Field";
import styles from "./OsmNameField.module.css";

export const NAME_LABEL = "Table names start with";
export const NAME_NOTE = "You get up to three tables. Empty ones are skipped.";

/** The names of the person's own tables, which are the ones a new table's
 * must differ from; null until they are read, and when they cannot be. */
function useOwnTableNames(): string[] | null {
  const me = useSignedInSqlName();
  const [tables, setTables] = useState<Awaited<ReturnType<typeof readTables>> | null>(null);
  useEffect(() => {
    let cancelled = false;
    readTables().then((read) => { if (!cancelled) setTables(read); }, () => {});
    return () => { cancelled = true; };
  }, []);
  return useMemo(() => tables?.filter(({ owner }) => !ownedByOther(owner, me)).map(({ name }) => name) ?? null, [tables, me]);
}

/** What the tables of an OpenStreetMap import are called: the start, which is
 * the person's, and the names as they would be now. */
export function OsmNameField({ value, stem, onChange, onTakeBack }: {
  value: string;
  /** What the names start with, also while the field is empty. */
  stem: string;
  onChange: (value: string) => void;
  /** Escape in the field: the start from before the typing. */
  onTakeBack?: (old: string) => void;
}) {
  const taken = useOwnTableNames();
  const names = taken && osmTableNames(stem, taken);
  return (
    <div className={styles.field}>
      <FieldLabel htmlFor="osm-name">{NAME_LABEL}</FieldLabel>
      <TextInput
        tier="place"
        id="osm-name"
        className={styles.input}
        value={value}
        spellCheck={false}
        aria-describedby="osm-name-note"
        onChange={(event) => onChange(event.target.value)}
        onTakeBack={onTakeBack}
      />
      <div id="osm-name-note" className={styles.note}>
        <p>{NAME_NOTE}</p>
        {names && (
          <ul>
            {names.map((name) => <li key={name}>{name}</li>)}
          </ul>
        )}
      </div>
    </div>
  );
}
