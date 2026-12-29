"use client";

import { Button } from "../ui/Button";
import { TechnicalDetail } from "../ui/ErrorNote";
import { formatExactTime } from "../when";
import { NamedSentence } from "../table-page/NamedSentence";
import { refreshWords } from "../table-page/refresh-outcome";
import type { RefreshRun } from "../table-page/refresh-runs";

/** The refresh was refused, so the row's own facts still hold: any other end
 * leaves open what the table is now. */
export function wasRefused(run: RefreshRun): boolean {
  return ["unchanged", "connection_failed", "connection_deleted", "refused"].includes(run.outcome?.kind ?? "");
}

/** What came of one copied table's refresh, in the words of the table's own
 * page. The row has a button to refresh again, and the connection's page is
 * this one, so only reading the list again is offered here. */
export function SnapshotRefreshNote({ name, run, className, onReload }: {
  name: string;
  run: RefreshRun;
  className: string;
  onReload: () => void;
}) {
  const words = run.outcome && refreshWords(run.outcome, { together: run.together, dataFrom: formatExactTime(run.before.at) });
  if (!words) return null;
  return (
    <div className={className} role="alert" data-refresh-outcome={run.outcome?.kind}>
      <NamedSentence sentence={words.sentence} name={name} />
      {words.detail && <TechnicalDetail detail={words.detail} />}
      {(words.action === "reload" || words.action === "back") && <Button onClick={onReload}>Reload</Button>}
    </div>
  );
}
