import { knownSettled } from "@/lib/query/settled-sql";
import { computeWidgetValues, countedFrom, type WidgetValues } from "@/lib/widget-service";
import { resolvePublication, requirePublicationScope } from "./publication-scope";
import { taggedPublication, tagOf, type Holds } from "./publication-tag";

/** What a reader is answered: the numbers, or null for one who holds them,
 * and the tag they may be kept under. */
export interface OpeningNumbers { values: WidgetValues | null; tag: string | null }

/** The map's state as its view's tag names it, with an ending of its own: who
 * keeps both sees that they belong together, and the view's tag alone never
 * confirms numbers that were not sent. */
const numbersTag = (state: string | null) => state && state.replace(/"$/, '.numbers"');

/**
 * The numbers on a published map's cards as it opens: nothing chosen on a
 * card, and the timeline where the author left it. Null for a link that shows
 * none.
 *
 * They are counted for each reader who does not hold them, and kept nowhere
 * here, so who names a tag is always answered from the map as it stands. They
 * go out without a tag where they would come out otherwise by themselves: what
 * is behind a card reads the clock or draws random rows, a card failed, or
 * the data changed while they were counted. A card on a hidden layer counts as
 * any other. The view has nothing of such a layer and keeps its own tag, so
 * whoever keeps a map asks the numbers whether they may be kept.
 */
export async function openingNumbers(token: string, holds: Holds, signal?: AbortSignal): Promise<OpeningNumbers | null> {
  const standing = await taggedPublication(token, signal);
  if (!standing?.publication.map.widgetsPublished) return null;
  const { map, layers, scope } = standing.publication, tag = numbersTag(standing.tag);
  const held = tag !== null && !!holds?.(tag), from = countedFrom(map.widgets, layers);
  // A tag's name can be told from the view's. Only what is known to stay the
  // same is confirmed at once; the rest is counted, and judged with it.
  if (held && knownSettled(from.layers, from.fields)) return { values: null, tag };
  let settled = false;
  const values = await computeWidgetValues(scope, map, layers, [], undefined, signal, (same) => { settled = same; });
  requirePublicationScope(scope);
  const current = settled && tag !== null ? resolvePublication(token) : null;
  const kept = current && numbersTag(tagOf(current)) === tag ? tag : null;
  return { values: kept !== null && held ? null : values, tag: kept };
}
