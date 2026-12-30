import type { FailureKind } from "./read-failure";

/** What a failed read means to whoever waited for it, in one place for the
 * lists, for a map that is opened and for a published page. */
export const HAPPENED: Record<FailureKind, string> = {
  silent: "The server can’t be reached. Check your connection, then try again.",
  busy: "The server is busy. Try again in a moment.",
  slow: "The server did not answer in time. Try again in a moment.",
  other: "Something went wrong on the server. Try again in a moment.",
};
