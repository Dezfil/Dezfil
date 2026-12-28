import { serverUnreachable, unexplainedAnswer } from "./failure-copy";

/**
 * A read that did not come, with what is known of it. The message is the
 * sentence a note shows; the facts beside it are for a screen that has to
 * tell a silent server from a busy one and one read of several from
 * another, which a sentence cannot carry: two failures may read the same.
 */

export interface FailureFacts {
  /** The answer's status; null when no answer came. */
  status: number | null;
  /** The server's own code and words, where its answer had them. */
  code: string | null;
  words: string | null;
  /** Which read it was, on a screen that makes several. */
  request?: string;
}

export class ReadFailure extends Error {
  constructor(message: string, readonly facts: FailureFacts) {
    super(message);
    this.name = "ReadFailure";
  }
}

const SILENT: FailureFacts = { status: null, code: null, words: null };

/** The failure a refused answer stands for. An answer without the app's
 * own words, a proxy's page or none at all, keeps its status. */
export async function refusedRead(response: Response): Promise<ReadFailure> {
  let code: unknown;
  let words: unknown;
  try {
    ({ code, message: words } = ((await response.json()) as { error: { code?: unknown; message?: unknown } }).error);
  } catch {
    // No words of the app's.
  }
  const own = typeof words === "string" && words !== "" ? words : null;
  return new ReadFailure(own ?? unexplainedAnswer(response.status), {
    status: response.status,
    code: typeof code === "string" ? code : null,
    words: own,
  });
}

/** Read an address, or throw what failed. `doing` completes "Couldn't …"
 * for a server that does not answer. */
export async function readJson<T>(doing: string, url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new ReadFailure(serverUnreachable(doing), SILENT);
  }
  if (!response.ok) throw await refusedRead(response);
  try {
    return (await response.json()) as T;
  } catch (cause) {
    // Words that are no JSON came whole; anything else broke off on the way.
    const facts = cause instanceof SyntaxError ? { ...SILENT, status: response.status } : SILENT;
    throw new ReadFailure(cause instanceof Error ? cause.message : serverUnreachable(doing), facts);
  }
}

/** The same read, its failure marked as this one's. */
export function asRequest<T>(request: string, read: Promise<T>): Promise<T> {
  return read.catch((cause: unknown) => {
    throw cause instanceof ReadFailure ? new ReadFailure(cause.message, { ...cause.facts, request }) : cause;
  });
}

/** What is known of any failure caught; nothing when it was no read's. */
export const failureFacts = (cause: unknown): FailureFacts | undefined => (cause instanceof ReadFailure ? cause.facts : undefined);

export type FailureKind = "silent" | "busy" | "slow" | "other";

/** What happened, as far as a person can act on it. */
export function failureKind(facts: FailureFacts | undefined): FailureKind {
  if (!facts) return "other";
  const { status, code } = facts;
  if (status === null) return "silent";
  if (status === 408 || status === 504 || code?.endsWith("_timeout")) return "slow";
  return status === 429 || status === 503 ? "busy" : "other";
}
