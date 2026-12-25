import type { TemplateList } from "@/lib/templates/card";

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
