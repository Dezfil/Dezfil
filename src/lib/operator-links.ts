import { externalSignIn } from "@/lib/auth/external-sign-in/config";

/**
 * The pages of whoever runs this instance that people are led to: the
 * operator's own, from every published map, and the help and the sign-in
 * service's front page, from the side menu. Each is named by a variable and
 * none is offered while its variable is unset.
 */

const ON_THIS_COMPUTER = ["localhost", "127.0.0.1", "[::1]"];

/** An address that may stand in a link: https, or http on the computer itself,
 * without a user name or a password. Null for anything else, unset among it. */
export function linkAddress(raw: string | undefined): string | null {
  let url: URL;
  try { url = new URL(raw?.trim() ?? ""); } catch { return null; }
  if (url.username || url.password) return null;
  return url.protocol === "https:" || (url.protocol === "http:" && ON_THIS_COMPUTER.includes(url.hostname)) ? url.href : null;
}

/** The page that says who runs the instance: DEZFIL_OPERATOR_URL. */
export function operatorPage(): string | null {
  return linkAddress(process.env.DEZFIL_OPERATOR_URL);
}

/** What the side menu leads to outside the app. */
export interface WorkspaceLinks {
  /** The operator's help: DEZFIL_HELP_URL. */
  readonly help: string | null;
  /** The front page of the sign-in service, where people manage the account
   * they sign in with. */
  readonly service: string | null;
}
export function workspaceLinks(): WorkspaceLinks {
  const mode = externalSignIn();
  return { help: linkAddress(process.env.DEZFIL_HELP_URL), service: mode.enabled ? new URL("/", mode.doorUrl).href : null };
}

/** The variables set to an address no link may carry, for the start's log. */
export function unusableLinks(): string[] {
  const named: [string, string | undefined][] = [["DEZFIL_OPERATOR_URL", process.env.DEZFIL_OPERATOR_URL], ["DEZFIL_HELP_URL", process.env.DEZFIL_HELP_URL], ["DEZFIL_PAUSE_LINK", process.env.DEZFIL_PAUSE_LINK]];
  return named.filter(([, raw]) => raw && !linkAddress(raw)).map(([name]) => name);
}
