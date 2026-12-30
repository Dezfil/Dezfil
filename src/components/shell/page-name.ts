import { SETTINGS_PATH } from "@/components/settings/settings-address";

/**
 * Which pages say their name themselves, as a title in the page: the lists,
 * every tab of Settings and the API reference. The bar at the top does not
 * repeat it there. It names SQL, which has no title in the page, and Home,
 * which greets; and on the page of one thing its name is the way back to the
 * list, also while that page loads and when the thing is missing. So the rule
 * reads the address alone, never what the page has found.
 */
const NAMED_BY_TITLE: ReadonlySet<string> = new Set([
  "/projects",
  "/maps",
  "/workflows",
  "/data",
  "/connections",
  "/templates",
  "/users",
  "/developer",
  SETTINGS_PATH,
]);

export function namedByTitle(pathname: string): boolean {
  return NAMED_BY_TITLE.has(pathname) || pathname.startsWith(`${SETTINGS_PATH}/`);
}

/** What an entry of the side menu tells a screen reader: that it is the page
 * one is on, or that this page belongs to it, as an open map does to Maps. */
export function currentMark(pathname: string, href: string): "page" | "true" {
  return pathname === href || namedByTitle(pathname) ? "page" : "true";
}
