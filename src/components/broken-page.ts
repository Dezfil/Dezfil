/**
 * What the card says in the place of a page that broke while it was drawn:
 * what stopped, by the address, what of the work is safe, and the way on.
 */

export interface BrokenWords {
  title: string;
  text: string;
  back: { says: string; href: string };
}

const HOME = { says: "Go to Home", href: "/" };
const MAPS = { says: "Go to Maps", href: "/maps" };

/** One item's page, by the first part of its address. */
const ITEMS = new Map([
  ["maps", { title: "This map stopped working", back: MAPS }],
  ["workflows", { title: "This workflow stopped working", back: { says: "Go to Workflows", href: "/workflows" } }],
  ["tables", { title: "This dataset stopped working", back: { says: "Go to Data", href: "/data" } }],
  ["projects", { title: "This project stopped working", back: { says: "Go to Projects", href: "/projects" } }],
]);

/** The list pages, and what each lists. */
const LISTS = new Map([
  ["maps", "maps"],
  ["data", "datasets"],
  ["workflows", "workflows"],
  ["projects", "projects"],
  ["connections", "connections"],
  ["templates", "templates"],
  ["users", "users"],
]);

/** A link to the address one is at goes nowhere, so a list leads to Home and
 * Home to Maps. */
function where(pathname: string | null): Omit<BrokenWords, "text"> {
  const [section, item] = (pathname ?? "?").split("/").filter(Boolean);
  if (section === undefined) return { title: "This page stopped working", back: MAPS };
  const one = item === undefined ? undefined : ITEMS.get(section);
  if (one) return one;
  const list = item === undefined ? LISTS.get(section) : undefined;
  return { title: list ? `The list of ${list} stopped working` : "This page stopped working", back: HOME };
}

/** `unsaved` is whether the page knew of a change that is not saved. The card
 * never says that such a change is safe. */
export function brokenPage(pathname: string | null, unsaved: boolean): BrokenWords {
  const saved = unsaved ? "Your last change may not be saved." : "Everything that was saved is still there.";
  return { ...where(pathname), text: `${saved} Reload to go on.` };
}

/** Whether an address is a published map's: it is read by other people, who
 * are told nothing of the workspace. */
export const isPublished = (pathname: string | null): boolean => pathname?.startsWith("/v/") ?? false;

/** The message of what was thrown and the server's number for it, without the
 * lines of a stack some messages carry. Null when there is neither. */
export function brokenDetail(thrown: unknown): string | null {
  const { message, digest } = (typeof thrown === "object" && thrown !== null ? thrown : { message: thrown }) as { message?: unknown; digest?: unknown };
  const lines = typeof message === "string" ? message.split("\n") : [];
  const stack = lines.findIndex((line) => /^\s*at\s\S/.test(line));
  const words = (stack < 0 ? lines : lines.slice(0, stack)).join("\n").trim();
  return [words, typeof digest === "string" && digest !== "" ? `Digest ${digest}` : ""].filter(Boolean).join("\n") || null;
}
