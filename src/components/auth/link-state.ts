import { pause } from "../server-wait";
import { newLinkLine } from "./entry-settings";

/**
 * What the page a sign-in link opens shows. It asks the server whether the
 * link works before it draws a form, and says that a link does not work only
 * once the server has said so. Each link opened in the tab is a round of its
 * own, and what belongs to an earlier round changes nothing any more.
 */

/** "unknown" is no answer: the question failed, or took too long. */
export type LinkAnswer = "works" | "dead" | "unknown";
export interface LinkPage {
  round: number;
  secret: string;
  shows: "asking" | "form" | "dead";
  /** The form was sent, and the link had died meanwhile. */
  afterForm?: boolean;
}
export type LinkEvent =
  | { happened: "opened"; round: number; secret: string }
  | { happened: "answered"; round: number; answer: LinkAnswer }
  | { happened: "refused"; round: number };

export const NO_LINK_YET: LinkPage = { round: 0, secret: "", shows: "asking" };

export function linkPage(page: LinkPage, event: LinkEvent): LinkPage {
  const { round } = event;
  if (event.happened === "opened") return { round, secret: event.secret, shows: event.secret ? "asking" : "dead" };
  if (round !== page.round) return page;
  if (event.happened === "refused") return page.shows === "form" ? { ...page, shows: "dead", afterForm: true } : page;
  // Once a form stands, no answer takes it away.
  return page.shows === "asking" ? { ...page, shows: event.answer === "dead" ? "dead" : "form" } : page;
}

/** The link's secret, from the part of the address the browser keeps to itself. */
export function secretIn(hash: string): string {
  return new URLSearchParams(hash.replace(/^#/, "")).get("secret") ?? "";
}

/** How long the page waits for the answer before it shows the form. */
export const ASKING_MS = 5_000;

/** Asks once, and always ends: without an answer in time nothing is known.
 * Whoever asks can end it earlier with the controller. */
export async function askWhetherItWorks(secret: string, asking: AbortController, fetcher: typeof fetch = fetch): Promise<LinkAnswer> {
  const { signal } = asking;
  const answer = (async (): Promise<LinkAnswer> => {
    const response = await fetcher("/api/auth/link", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ secret }), cache: "no-store", signal });
    const { usable } = response.ok ? await response.json() as { usable?: unknown } : {};
    return usable === true ? "works" : usable === false ? "dead" : "unknown";
  })().catch((): LinkAnswer => "unknown");
  const first = await Promise.race([answer, pause(ASKING_MS, signal).then((): LinkAnswer => "unknown")]);
  asking.abort();
  return first;
}

export const CHECKING_LINK = "Checking this sign-in link…";
export const DEAD_LINK = "This sign-in link doesn’t work";
export const GO_TO_SIGN_IN = "Go to sign in";
/** The usual reasons, the same for every link. The person to ask follows once
 * the page knows whether the workspace names one: undefined until then. */
export function deadLinkText(contact: string | null | undefined): string {
  const usual = "It may have been used already, have expired, or been replaced by a newer one.";
  return contact === undefined ? usual : `${usual} ${newLinkLine(contact)}`;
}
