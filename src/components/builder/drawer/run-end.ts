/**
 * What is said of a run that did not end as it should.
 *
 * Several requests stand behind Run, and what may be said depends on which
 * of them went wrong and on how much is known of it: before anything ran the
 * tool can be run again, while a run whose answers stopped may still make
 * its dataset, and once the dataset is there "run it again" would only meet
 * its own name.
 */

/** What an answer was about. */
export type RunPart =
  /** The recipe and its step, before anything runs. */
  | "prepare"
  /** The request that starts the run. */
  | "start"
  /** The run itself, as its own record tells it. */
  | "run"
  /** Asking how the run is going. */
  | "follow"
  /** Reading the dataset that it made. */
  | "read"
  /** Adding that dataset to the map. */
  | "layer";

/** Stands for a code where a proxy turned the request away: the app never had
 * it, so nothing came of it. */
export const NOT_TAKEN = "not_taken";

export interface RunTrouble {
  part: RunPart;
  /** The server's code, or NOT_TAKEN; null when no answer of its own came, so
   * that nothing is known of what it did. */
  code: string | null;
  /** Its words, or what is known without them. */
  words: string | null;
}

export type RunEnd =
  /** The server's own reason, which says what to do. */
  | { kind: "refused"; words: string }
  /** Nothing was made, for no reason that a person can act on. */
  | { kind: "failed"; detail: string | null }
  /** The answers stopped while it ran. */
  | { kind: "lost" }
  /** It may still be at work, and this page no longer follows it. */
  | { kind: "open"; detail: string | null }
  /** The dataset is there and was refused on the map. */
  | { kind: "not_added"; table: string; detail: string | null }
  /** The dataset is there, and what became of its layer is not known. */
  | { kind: "unknown"; table: string };

/** Whether the server gave no reason of its own: no answer, or only that it
 * failed. */
export const withoutReason = (code: string | null): boolean => code === null || code === NOT_TAKEN || code === "internal";

/** How the run ended, from what went wrong and the dataset it had made. */
export function runEnd({ part, code, words }: RunTrouble, made: string | null): RunEnd {
  if (made !== null) {
    return part === "layer" && code !== null ? { kind: "not_added", table: made, detail: words } : { kind: "unknown", table: made };
  }
  if (part === "follow") return code === null || code === NOT_TAKEN ? { kind: "lost" } : { kind: "open", detail: words };
  if (part === "start" && code === null) return { kind: "lost" };
  return withoutReason(code) || words === null ? { kind: "failed", detail: words } : { kind: "refused", words };
}

export interface RunEndWords {
  /** The sentence, in the parts around the dataset's name where it has one. */
  text: string;
  table: string | null;
  after: string;
  detail: string | null;
}

/** The sentence for it. `kept` says whether the form that asked is still
 * there with what was typed into it. */
export function runEndWords(end: RunEnd, tool: string, kept: boolean): RunEndWords {
  const say = (text: string, detail: string | null = null): RunEndWords => ({ text, table: null, after: "", detail });
  const look = `${tool} may still finish. Look in Data before you run it again.`;
  switch (end.kind) {
    case "refused":
      return say(end.words);
    case "failed":
      return say(`${tool} didn’t finish.${kept ? " Your settings are kept, so you can run it again." : ""}`, end.detail);
    case "lost":
      return say(`The connection was lost. ${look}`);
    case "open":
      return say(look, end.detail);
    case "not_added":
      return { text: `${tool} made the dataset `, table: end.table, after: ", but it could not be added to this map. You find it in Data.", detail: end.detail };
    case "unknown":
      return { text: `${tool} made the dataset `, table: end.table, after: ". It is not known whether it is on this map. Reload the page to see.", detail: null };
  }
}
