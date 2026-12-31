import type { Layer } from "@/lib/metadata/maps";
import { legendLabelsOf, type LegendLabels } from "@/lib/style/legend-keys";
import type { LegendAttrs } from "@/lib/viz";
import type { LegendLiveText } from "./LegendTab";

/**
 * The Legend tab's live text left once the server refuses a save of it.
 * From then on the page holds the refused text with the layer (`held`: the
 * server's layer with every change that is not stored over it), so the live
 * copy leaves: the title, each label and each variable name still
 * showing what the refused save sent follows the layer, and one holding
 * other text, typed or saved since, keeps it. A field left showing only the
 * layer's text needs no live text and is dropped.
 */
export function withoutRefusedLegendText(
  live: LegendLiveText,
  refused: Record<string, unknown>,
  held: Layer | undefined,
): LegendLiveText {
  const next: LegendLiveText = { ...live };
  if ("legendTitle" in refused && next.legendTitle !== undefined && next.legendTitle === refused.legendTitle) {
    delete next.legendTitle;
  }
  if ("legendLabelsByKey" in refused && next.legendLabelsByKey !== undefined) {
    const labels = withoutRefused(next.legendLabelsByKey, refused.legendLabelsByKey as LegendLabels | null, held ? legendLabelsOf(held) : null);
    if (labels.same) delete next.legendLabelsByKey;
    else next.legendLabelsByKey = labels.texts as LegendLabels | null;
  }
  if ("legendAttrs" in refused && next.legendAttrs !== undefined) {
    const attrs = withoutRefused(next.legendAttrs, refused.legendAttrs as LegendAttrs | null, held?.legendAttrs ?? null);
    if (attrs.same) delete next.legendAttrs;
    else next.legendAttrs = attrs.texts as LegendAttrs | null;
  }
  return next;
}

type Texts = Readonly<Record<string, string | null>> | null;

/** A text by its key: null where it is hidden, undefined where it is automatic. */
const textOf = (texts: Texts | undefined, key: string) => (texts && Object.hasOwn(texts, key) ? texts[key] : undefined);

/** The live texts with those the refused save sent put back to what the layer
 * shows, and whether nothing but the layer's own is left. */
function withoutRefused(local: Texts, sent: Texts | undefined, shown: Texts): { texts: Texts; same: boolean } {
  const keys = [...new Set([local, sent, shown].flatMap((texts) => Object.keys(texts ?? {})))];
  const merged = Object.fromEntries(keys.flatMap((key) => {
    const text = textOf(local, key) === textOf(sent, key) ? textOf(shown, key) : textOf(local, key);
    return text === undefined ? [] : [[key, text]];
  }));
  return { texts: Object.keys(merged).length ? merged : null, same: keys.every((key) => textOf(merged, key) === textOf(shown, key)) };
}
