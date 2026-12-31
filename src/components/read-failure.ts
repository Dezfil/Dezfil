import { screenWords, serverUnreachable, unexplainedAnswer } from "./failure-copy";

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
  const own = typeof words === "string" && words !== "" ? screenWords(words) : null;
  return new ReadFailure(own ?? unexplainedAnswer(response.status), {
    status: response.status,
    code: typeof code === "string" ? code : null,
    words: own,
  });
}

/** Read an address, or throw what failed. `doing` completes "Couldn't …"
 * for a server that does not answer. `ask` is for a read that is patient with
 * a busy server. */
export async function readJson<T>(
  doing: string,
  url: string,
  init?: RequestInit,
  ask: (url: string, init?: RequestInit) => Promise<Response> = fetch,
): Promise<T> {
  let response: Response;
  try {
    response = await ask(url, init);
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

/** The list out of an answer, or out of one part of it. An answer without it
 * did not bring the list: it is never taken for an empty one. */
export function listIn<T>(answer: unknown, part?: string): T[] {
  const list = part === undefined ? answer : (answer as Record<string, unknown> | null)?.[part];
  if (Array.isArray(list)) return list as T[];
  throw new ReadFailure(unexplainedAnswer(200), { ...SILENT, status: 200 });
}

/** Read an address for its list, or throw what failed. */
export async function readList<T>(doing: string, url: string, part?: string, init?: RequestInit): Promise<T[]> {
  return listIn<T>(await readJson<unknown>(doing, url, init), part);
}

/** The same read, its failure marked as this one's. */
export function asRequest<T>(request: string, read: Promise<T>): Promise<T> {
  return read.catch((cause: unknown) => {
    throw cause instanceof ReadFailure ? new ReadFailure(cause.message, { ...cause.facts, request }) : cause;
  });
}

/** What is known of any failure caught; nothing when it was no read's. */
export const failureFacts = (cause: unknown): FailureFacts | undefined => (cause instanceof ReadFailure ? cause.facts : undefined);

/** Whether the app itself said that what was asked for is gone, or out of
 * reach. A proxy's 404 says nothing of the kind. */
export const saysNotFound = (facts: FailureFacts | undefined): boolean => facts?.status === 404 && facts.code === "not_found";

export type FailureKind = "silent" | "busy" | "slow" | "other";

/** What happened, as far as a person can act on it. */
export function failureKind(facts: FailureFacts | undefined): FailureKind {
  if (!facts) return "other";
  const { status, code } = facts;
  if (status === null) return "silent";
  if (status === 504 || code?.endsWith("_timeout")) return "slow";
  return status === 429 || status === 503 ? "busy" : "other";
}
