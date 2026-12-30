/**
 * The page somebody asked for before they were sent to sign in. It travels in
 * the sign-in page's own address, which anybody can write a link to, so what
 * is read out of it is a page of this app or nothing. Browser-safe: the front
 * check writes and reads it, the sign-in page reads it.
 */
const PARAMETER = "next";

/** The first part of every page's address in the workspace. A page is asked
 * for only by one of these names, so the ways in, the API, what the server
 * draws its pictures from and whatever else answers here are never one.
 * Home is not among them: who opens the instance asks for no page, and lands
 * where the settings say. */
export const WORKSPACE_PAGES: readonly string[] = [
  "connections", "data", "developer", "maps", "projects", "settings", "sql", "tables", "templates", "users", "workflows",
];

/** Longer than any page's address carried this way. The whole sign-in address
 * goes out in an answer's headers, for which a proxy often has 4 KB in all,
 * and a character takes up to three times its room there, encoded. */
const LONGEST = 2_000;
const carrying = (page: string) => `/sign-in?${PARAMETER}=${encodeURIComponent(page)}`;
/** A slash, a backslash or a control character, encoded: for this app a part
 * of a name, for something on the way that decodes it perhaps a new address. */
const ENCODED_TURN = /%(?:[01][0-9a-f]|2f|5c|7f)/i;

/** The address as the page it leads to in this app, path and parameters, or
 * null. The browser's own parser reads it, against this app's origin, and it
 * has to come out as it went in: what the parser had to repair (a backslash,
 * a line break, dots in the path, a host) was not written by this app. */
function pageOfThisApp(address: string, origin: string): string | null {
  let read: URL;
  try { read = new URL(address, origin); } catch { return null; }
  if (read.origin !== origin || read.username || read.password) return null;
  const page = read.pathname + read.search;
  if (page !== address || read.pathname.includes("//") || ENCODED_TURN.test(read.pathname)) return null;
  if ((origin + carrying(page)).length >= LONGEST) return null;
  return WORKSPACE_PAGES.includes(read.pathname.split("/")[1]) ? page : null;
}

/** The page the sign-in page's address carries. Given twice it is none: which
 * of the two counts would be anybody's guess. */
export function askedPage(search: string, origin: string): string | null {
  const given = new URLSearchParams(search).getAll(PARAMETER);
  return given.length === 1 ? pageOfThisApp(given[0], origin) : null;
}

/** The sign-in page's address for somebody who asked for this page. */
export function signInAddress(asked: string, origin: string): string {
  const page = pageOfThisApp(asked, origin);
  return page === null ? "/sign-in" : carrying(page);
}
