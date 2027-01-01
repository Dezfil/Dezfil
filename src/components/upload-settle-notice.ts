import { skipTone, underSource, withSkips } from "./skipped-members";
import type { SettleReport } from "./upload-queue";
import type { NoticeTone } from "./use-transient-notice";

/** Every file of the batch landed, though one may lack a part. */
const landed = (report: SettleReport) => report.failed === 0 && report.unconfirmed === 0 && report.notStarted === 0;

/** A settled batch's outcome: a batch that landed whole is a success, one
 * where nothing landed and a file failed is a failure, and anything between
 * (some landed, an answer lost, files stopped, a part of a file left out) is a
 * warning. */
export function settleTone(report: SettleReport): NoticeTone {
  if (landed(report)) return skipTone(report.skips);
  return report.failed > 0 && report.imported === 0 && report.unconfirmed === 0 ? "danger" : "warn";
}

/** The batch's failed files in one clause, or null when none failed. A lone
 * failure carries its file's own refusal: the dialog showed it, and once the
 * dialog is closed this is the only place left to say it. */
export function failedFilesClause(report: SettleReport): string | null {
  const failed = report.entries.filter((e) => e.state === "failed");
  if (report.failed === 0) return null;
  if (report.failed > 1) {
    return `${report.failed} files could not be imported (${failed.map((e) => e.name).join(", ")})`;
  }
  const reason = failed[0]?.error?.trim().replace(/\.$/, "");
  return `${failed.map((e) => e.name).join(", ")} could not be imported${reason ? `: ${reason}` : ""}`;
}

/** The files whose answer was lost, in one clause, or null when there are none:
 * they may be there, and the list of tables says so. */
export function unconfirmedFilesClause(report: SettleReport): string | null {
  const lost = report.entries.filter((e) => e.state === "unconfirmed");
  if (report.unconfirmed === 0) return null;
  return `${lost.map((e) => e.name).join(", ")} could not be confirmed, look for ${lost.length === 1 ? "it" : "them"} in Data`;
}

/** One settled file batch, told as one notice:
 * outcomes named by file, because outside a closed host this text is the
 * only account. Extracted unchanged from the Data Explorer host so the
 * connection page tells the same story, in the tone of its outcome. */
export function uploadSettleNotice(report: SettleReport): {
  text: string | null;
  clean: boolean;
  tone: NoticeTone;
} {
  const tone = settleTone(report);
  const clean = landed(report);
  const bits: string[] = [];
  if (report.tables.length === 1 && report.files === 1) {
    bits.push(`${report.tables[0].name} is ready.`);
  } else if (report.tables.length > 0) {
    bits.push(
      report.tables.length === 1
        ? "1 table ready."
        : `${report.tables.length} tables ready.`,
    );
  }
  const failed = failedFilesClause(report);
  if (failed !== null) bits.push(failed);
  const lost = unconfirmedFilesClause(report);
  if (lost !== null) bits.push(lost);
  if (report.notStarted > 0) {
    bits.push(`${report.notStarted} not started`);
  }
  const text = withSkips(
    bits.join(" · "),
    report.skips.length
      ? report.skips.map(underSource)
      : null,
  );
  return { text, clean, tone };
}
