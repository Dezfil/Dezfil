import type { Corner } from "@/lib/corners";
import type { ExportImageDefinition } from "@/lib/export/image-definition";

/** Where a credit goes that has to leave its corner: the corners a reader
 * looks for it in first. */
const CREDIT_CORNERS: readonly Corner[] = ["bottom-right", "bottom-left", "top-right", "top-left"];

/** The corners the credit cannot take, each with the reason: another part of
 * the image stands there. The title has the one at the top left. */
export function takenCorners({ legend, title }: Pick<ExportImageDefinition, "legend" | "title">, legendPresent: boolean): Partial<Record<Corner, string>> {
  return {
    ...(legend.visible && legendPresent ? { [legend.corner]: "The legend is in this corner" } : null),
    ...(title ? { "top-left": "The title is in this corner" } : null),
  };
}

/** The image with its credit out of a corner that something else took: the
 * person just chose that other part, so the credit is the one that moves. */
export function clearCredit(def: ExportImageDefinition, legendPresent: boolean): ExportImageDefinition {
  const taken = takenCorners(def, legendPresent);
  const credit = def.credit ?? { corner: "bottom-right" as const, size: "m" as const };
  if (!taken[credit.corner]) return def;
  const corner = CREDIT_CORNERS.find((free) => !taken[free]) ?? credit.corner;
  return { ...def, credit: { ...credit, corner } };
}
