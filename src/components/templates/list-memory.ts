import type { TemplateList } from "@/lib/templates/card";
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
  left = null;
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

/** The filter as a template was opened from the list, for the way back. */
let left: TemplateFilter | null = null;

export function rememberFilter(filter: TemplateFilter): void {
  left = filter;
}

export function filterLeft(): TemplateFilter {
  return left ?? { query: "", picked: "all" };
}

/** The page has it now, and going elsewhere from there starts it anew. */
export function forgetFilter(): void {
  left = null;
}
