import type { DataTable } from "../api";

/**
 * What a refresh came to, and what may be said about it. The server's answer
 * alone does not decide: a refusal may stand beside data another refresh has
 * replaced, and an answer that got lost may have been a success. So the table
 * is read again, and what that finds decides.
 */

/** The data a table held at one moment. A new file is a new content. */
export interface TableMark {
  id: string;
  file: string;
  /** When the data came in. */
  at: string;
}

export function markOf(table: Pick<DataTable, "id" | "file" | "importedAt" | "createdAt">): TableMark {
  return { id: table.id, file: table.file, at: table.importedAt ?? table.createdAt };
}

export function sameData(a: TableMark, b: TableMark): boolean {
  return a.id === b.id && a.file === b.file;
}

export type RefreshAnswer =
  | { kind: "done" }
  /** Refused in the server's own words. */
  | { kind: "refused"; code: string; message: string }
  /** No answer came, or none that Dezfil gave. */
  | { kind: "lost" };

/** What reading the table again found. */
export type ReadAgain = { kind: "table"; mark: TableMark } | { kind: "gone" } | { kind: "unread" };

/** The database connection a table was copied from, as it stands now. */
export interface ConnectionNow {
  id: string;
  name: string;
  state: "failing" | "works" | "deleted" | "unread";
}

export type RefreshOutcome =
  | { kind: "refreshed" }
  /** The table is as it was. `why` is the reason where it is about the file
   * and was written for the person, who may have to do something about it. */
  | { kind: "unchanged"; detail: string } | { kind: "unchanged"; why: string }
  | { kind: "connection_failed"; detail: string; connection: { id: string; name: string } }
  | { kind: "connection_deleted" }
  | { kind: "member_deleted" }
  /** Refused, and the table could not be read again: nothing is said about
   * its data. */
  | { kind: "refused"; detail: string }
  | { kind: "busy" }
  | { kind: "changed" }
  | { kind: "gone" }
  | { kind: "unknown" };

/** The server's codes for a database that did not answer. After either the
 * connection is marked as failing and refuses until it is tested again. */
const CONNECTION_CODES = new Set(["connection_failed", "egress_blocked"]);

/** The server's codes for a file that did not come, or is not the table's:
 * each says in a sentence of its own what is at the link. */
const FILE_CODES = new Set(["malformed_file", "remote_fetch_failed", "remote_timeout", "remote_too_large"]);

export function refreshOutcome({ before, answer, now, connection }: {
  before: TableMark;
  answer: RefreshAnswer;
  now: ReadAgain;
  connection: ConnectionNow | null;
}): RefreshOutcome {
  if (answer.kind === "done") return { kind: "refreshed" };
  if (now.kind === "gone") return { kind: "gone" };
  if (now.kind === "unread") {
    return answer.kind === "lost" ? { kind: "unknown" } : { kind: "refused", detail: answer.message };
  }
  if (!sameData(before, now.mark)) {
    const newer = now.mark.id === before.id && now.mark.at > before.at;
    return answer.kind === "lost" && newer ? { kind: "refreshed" } : { kind: "changed" };
  }
  if (answer.kind === "lost") return { kind: "unknown" };
  if (answer.code === "refresh_in_flight") return { kind: "busy" };
  if (answer.code === "input_changed") return { kind: "changed" };
  if (connection) {
    if (connection.state === "deleted" || (connection.state === "unread" && answer.code === "not_found")) {
      return { kind: "connection_deleted" };
    }
    if (connection.state === "failing" || CONNECTION_CODES.has(answer.code)) {
      return { kind: "connection_failed", detail: answer.message, connection: { id: connection.id, name: connection.name } };
    }
  } else if (answer.code === "not_found") {
    return { kind: "member_deleted" };
  }
  return FILE_CODES.has(answer.code) ? { kind: "unchanged", why: answer.message } : { kind: "unchanged", detail: answer.message };
}

/** What the reader can do about it. */
export type RefreshAction = "again" | "connection" | "reload" | "back";

export interface RefreshWords {
  /** `{name}` stands where the table's name goes, so a long one can be cut. */
  sentence: string;
  detail: string | null;
  action: RefreshAction | null;
}

const TOGETHER = "{name} and the tables imported with it";

/** What is said of an outcome; null for a success, which the page shows by
 * showing the new data. `dataFrom` is the time of the data that stayed. */
export function refreshWords(outcome: RefreshOutcome, { together, dataFrom }: { together: boolean; dataFrom: string }): RefreshWords | null {
  const notRefreshed = together ? `${TOGETHER} were not refreshed.` : "{name} was not refreshed.";
  const kept = `${notRefreshed} Your data from ${dataFrom} is still here, unchanged.`;
  switch (outcome.kind) {
    case "refreshed":
      return null;
    case "unchanged":
      return "why" in outcome ? { sentence: `${kept} ${outcome.why}`, detail: null, action: "again" } : { sentence: kept, detail: outcome.detail, action: "again" };
    case "connection_failed":
      return { sentence: `${kept} Its connection “${outcome.connection.name}” failed.`, detail: outcome.detail, action: "connection" };
    case "connection_deleted":
      return { sentence: `${kept} The connection it came from was deleted.`, detail: null, action: null };
    case "member_deleted":
      return { sentence: `${kept} A table that was imported with it was deleted, so they can’t be refreshed together.`, detail: null, action: null };
    case "refused":
      return { sentence: notRefreshed, detail: outcome.detail, action: "reload" };
    case "busy":
      return { sentence: "{name} is being changed by another refresh.", detail: null, action: "reload" };
    case "changed":
      return { sentence: "{name} was changed while this ran.", detail: null, action: "reload" };
    case "gone":
      return { sentence: "{name} was deleted.", detail: null, action: "back" };
    case "unknown":
      return {
        sentence: `The answer got lost, so it is not known whether ${together ? `${TOGETHER} were` : "{name} was"} refreshed.`,
        detail: null,
        action: "reload",
      };
  }
}

/** Under the name while a refresh runs: what runs, then what it means. */
export function runningWords(together: boolean): { lead: string; rest: string } {
  return together
    ? { lead: `Refreshing ${TOGETHER}.`, rest: "You can keep using them. They change when all the new data is here." }
    : { lead: "Refreshing {name}.", rest: "You can keep using it. It changes when all the new data is here." };
}

/** Said to a screen reader when the new data is there. */
export function refreshedWords(together: boolean): string {
  return together ? `${TOGETHER} were refreshed.` : "{name} was refreshed.";
}
