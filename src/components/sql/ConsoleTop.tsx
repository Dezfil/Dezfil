"use client";

import { formatCompactCount } from "../api";
import { PhoneTop, phoneTabs } from "../phone/PhoneTop";
import { Spinner } from "../Spinner";
import { Tabs } from "../ui/Tabs";
import { PARTS_GROUP, type ConsolePart } from "./console-parts";
import { counted } from "@/lib/counted";
import styles from "./SqlConsole.module.css";

/** The row at the top of the SQL page on a phone: the way back, and a tab
 * for each of the three parts. */
export function ConsoleTop({ part, onPart, tables, rows, running }: {
  part: ConsolePart;
  onPart: (part: ConsolePart) => void;
  /** How many tables there are; null until they are read. */
  tables: number | null;
  /** The rows of the result that is shown; null for none. */
  rows: number | null;
  running: boolean;
}) {
  const count = (n: number | null) => n !== null && <span className={styles.tabCount}>{formatCompactCount(n)}</span>;
  return (
    <PhoneTop back="/">
      <Tabs
        group={PARTS_GROUP}
        label="SQL"
        className={phoneTabs}
        fill
        value={part}
        onChange={onPart}
        tabs={[
          { value: "sources", name: tables === null ? "Sources" : `Sources, ${counted(tables, "table")}`, label: <>Sources {count(tables)}</> },
          { value: "query", label: "Query" },
          {
            value: "results",
            name: running ? "Results, running" : rows === null ? "Results" : `Results, ${counted(rows, "row")}`,
            label: <>Results {running ? <Spinner size={12} /> : count(rows)}</>,
          },
        ]}
      />
    </PhoneTop>
  );
}
