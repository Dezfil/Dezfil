"use client";
import { CheckIcon, ChevronIcon, XIcon } from "../../ui/icons";
import { useCutWords } from "../../ui/use-cut-words";
import { Spinner } from "../../Spinner";
import type { LayerDataDownloadPort } from "../use-layer-data-downloads";
import { DownloadDoor } from "./assistant-downloads";
import { CheckInspection, CheckNote } from "./CheckNote";
import { isCheckEntry } from "./check-note";
import type { RecordEntry } from "./record-projection";
import styles from "../AssistantPanel.module.css";

/**
 * One entry of the action record: the collapsed line, its inspection and
 * its download door. The line stays one line, cut at its end, and
 * carries the whole sentence where a pointer and assistive technology
 * can read it without opening anything; where the line had to cut, the
 * inspection opens with the whole sentence above the detail it already
 * held. Whether it had to cut is the line's own overflow at whatever
 * width the pane currently has, never a count of characters.
 */

export const OMITTED_NOTE = "The detail of this action was not kept. What it did is recorded; what it ran is not.";

/** The outcome's word, on the line's status dot and in the status region. */
export const STATUS_WORD: Record<RecordEntry["status"], string> = {
  running: "in progress", succeeded: "done", accepted: "accepted", refused: "not done", uncertain: "uncertain",
};

/** The inspection's line for a settled decision:
 * approval and decline by the person, and a gate the API records as
 * superseded by what ended it, this pane's Stop or, read back without
 * that knowledge, the request's end. */
export function decisionWords(entry: Pick<RecordEntry, "decision" | "failure">): string | null {
  if (entry.decision === "approved") return "Confirmed by you.";
  if (entry.decision === "declined") return "Cancelled by you.";
  if (entry.decision === "superseded") return entry.failure?.code === "stopped" ? "Stopped by you." : "Ended before it was confirmed.";
  return null;
}

export function RecordEntryRow({ entry, expanded, onToggle, liveText, layerDataDownloads, doors, failureWords }: {
  entry: RecordEntry;
  expanded: boolean;
  onToggle: () => void;
  /** The live turn's text, for a check's provisional observation. */
  liveText?: string;
  layerDataDownloads: LayerDataDownloadPort;
  doors: boolean;
  failureWords: (failure: NonNullable<RecordEntry["failure"]>) => string;
}) {
  const bad = entry.status === "refused" || entry.status === "uncertain";
  const running = entry.status === "running";
  const check = isCheckEntry(entry);
  const [words, cut] = useCutWords([entry.label, entry.status, entry.elapsed, check]);
  return (
    <div className={styles.recordEntry} data-record-entry={entry.id} data-status={entry.status} data-dropped={entry.dropped || undefined} data-tool={entry.tool} data-automatic={entry.automatic || undefined}>
      {check ? <CheckNote entry={entry} expanded={expanded} onToggle={onToggle} liveText={liveText} /> : (
      <button type="button" className={styles.line} aria-expanded={expanded} disabled={running} onClick={onToggle} title={entry.label}>
        <span className={styles.lineStatus} aria-label={STATUS_WORD[entry.status]}>
          {running ? <span data-running-mark><Spinner size={10} /></span> : bad ? <XIcon /> : <CheckIcon />}
        </span>
        <span className={styles.lineWords}>
          <span className={styles.verb} ref={words}>{entry.label}</span>
          {entry.failure && <span className={styles.lineNote} data-failure-code={entry.failure.code}>{failureWords(entry.failure)}</span>}
          {entry.status === "accepted" && <span className={styles.lineNote}>Accepted as a job{entry.jobId ? `: ${entry.jobId}` : ""}.</span>}
        </span>
        {entry.elapsed && <span className={styles.elapsed}>{entry.elapsed}</span>}
        <span className={styles.chevron}><ChevronIcon /></span>
      </button>
      )}
      {expanded && (
        <div className={styles.inspection} data-inspection>
          {cut && <p className={styles.sentence} data-sentence>{entry.label}</p>}
          {check && entry.check ? (
            <CheckInspection entry={entry} />
          ) : entry.omitted ? (
            <p className={styles.omitted} data-omitted>{OMITTED_NOTE}</p>
          ) : entry.sql !== undefined ? (
            <pre className={styles.sql} data-sql>{entry.sql}</pre>
          ) : entry.inputs.length > 0 ? (
            <dl className={styles.inspectionInputs} data-inputs>
              {entry.inputs.map(([key, value]) => (
                <div key={key} className={styles.inspectionInput}><dt>{key}</dt><dd>{value}</dd></div>
              ))}
            </dl>
          ) : null}
          {entry.history && (
            <p className={styles.historyLine} data-history>
              Map {entry.history.mapId}, {entry.history.step ? `history step ${entry.history.step}` : `change group ${entry.history.group}`}
            </p>
          )}
          {entry.decision && <p className={styles.historyLine} data-decision={entry.decision}>{decisionWords(entry)}</p>}
          <p className={styles.toolId} data-tool-id>{entry.tool}</p>
        </div>
      )}
      {doors && entry.download && entry.status === "succeeded" && (
        <div className={styles.lineDoor}><DownloadDoor door={entry.download} layerDataDownloads={layerDataDownloads} /></div>
      )}
    </div>
  );
}
