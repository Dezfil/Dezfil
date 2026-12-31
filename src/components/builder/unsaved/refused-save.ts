import { readApiError } from "../../api";

/** What went wrong, for the card over the map. */
export interface FailureWords {
  title: string;
  text: string;
}

const ended = (words: string) => (/[.!?…]["”’)]?$/.test(words) ? words : `${words}.`);

/** The answer of a server whose disk is full, which says what helps. */
const DISK_FULL = 507;

/** The server's own reason; that it had a problem, when that is all there is
 * to say. */
export async function refusalReason(response: Response): Promise<string | null> {
  return response.status >= 500 && response.status !== DISK_FULL ? null : ended(await readApiError(response));
}

const PROBLEM = "The server had a problem.";
/** Why a change was not stored, as its card begins. */
export const whyRefused = (reason: string | null): string => reason ?? PROBLEM;

/** An act on a layer that the server refused, which changed nothing. */
export async function refusedAct(response: Response, title: string): Promise<FailureWords> {
  return { title, text: (await refusalReason(response)) ?? `${PROBLEM} Try again.` };
}
