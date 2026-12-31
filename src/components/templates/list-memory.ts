import type { TemplateList } from "@/lib/templates/card";
import { privateStateOpen } from "../auth/private-state";
import type { TagPick } from "./template-model";

/**
 * The last template list this tab drew, so a page that shows templates
 * draws them at once when the person comes back to it, while it asks the
 * server again. In memory only: a reload starts without it.
 */
let last: TemplateList | null = null;

/** Only a list whose catalogue was read: any other says why it lists
 * nothing, and that is asked again each time. */
export function rememberTemplates(list: TemplateList): void {
  if (list.catalogue.state === "listed") last = list;
}

export function forgetTemplatesForTests(): void {
  last = null;
  forgetFilter();
}

export function rememberedTemplates(): TemplateList | null {
  return last;
}

/**
 * The list to draw: the refresh's answer, else what the server held at
 * once, else the remembered one. A server that has only just started holds
 * no catalogue yet, so its short list never takes the place of the one the
 * person has already seen; the refresh's answer does.
 */
export function standingTemplates(
  held: TemplateList | null,
  refreshed: TemplateList | null,
  remembered: TemplateList | null,
): TemplateList | null {
  if (refreshed) return refreshed;
  if (held && !(remembered && held.catalogue.state === "not_read")) return held;
  return remembered;
}

/** What the list was narrowed to. */
export interface TemplateFilter {
  query: string;
  picked: TagPick;
}

/**
 * The filter as it stands, for the way back from a template. The browser's
 * Back loads the page anew (auth/kept-traversals.ts), so this is kept in the
 * tab's own store as well, under the account's private prefix; a store that
 * refuses leaves the way back by the page's own links.
 */
let left: TemplateFilter | null = null;
const LEFT_KEY = "dezfil:templates:filter";

export function rememberFilter(filter: TemplateFilter): void {
  left = filter;
  if (!privateStateOpen()) return;
  try { globalThis.sessionStorage?.setItem(LEFT_KEY, JSON.stringify(filter)); } catch { /* the page still has it */ }
}

function kept(): TemplateFilter | null {
  if (!privateStateOpen()) return null;
  try {
    const { query, picked } = JSON.parse(globalThis.sessionStorage?.getItem(LEFT_KEY) ?? "{}") as Partial<TemplateFilter>;
    return typeof query === "string" && typeof picked === "string" ? { query, picked } : null;
  } catch { return null; }
}

export function filterLeft(): TemplateFilter {
  return left ?? kept() ?? { query: "", picked: "all" };
}

/** Another page was opened, and the list starts whole again. */
export function forgetFilter(): void {
  left = null;
  try { globalThis.sessionStorage?.removeItem(LEFT_KEY); } catch { /* nothing was kept */ }
}
