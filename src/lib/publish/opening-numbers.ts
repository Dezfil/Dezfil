import { knownSettled } from "@/lib/query/settled-sql";
import { computeWidgetValues, countedFrom, type WidgetValues } from "@/lib/widget-service";
import { newTurns, pressedQuery } from "./pressed-query";
import { resolvePublication } from "./publication-scope";
import { revisionOf, taggedPublication, tagOf, type Holds, type Tagged } from "./publication-tag";
import { answersOthers, drawPublication, endOfWaiting, type Standing } from "./shared-drawing";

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
 * They are counted for whoever does not hold them, once for all who ask at the
 * same time (shared-drawing.ts), and kept nowhere here, so who names a tag is
 * always answered from the map as it stands, and where the map was changed
 * while they were counted they are counted again. They go out without a tag where
 * they would come out otherwise by themselves: what is behind a card reads the
 * clock or draws random rows, a card failed, or the data changed while they
 * were counted. A card on a hidden layer counts as any other. The view has
 * nothing of such a layer and keeps its own tag, so whoever keeps a map asks
 * the numbers whether they may be kept.
 */
export async function openingNumbers(token: string, holds: Holds, signal?: AbortSignal): Promise<OpeningNumbers | null> {
  const end = endOfWaiting();
  // A state that has turned out to move by itself has no name here any more.
  let byItself: string | null = null;
  const found = (standing: Tagged): Standing<Counted> => {
    const { map, layers, scope } = standing.publication, tag = numbersTag(standing.tag), revision = revisionOf(standing.publication);
    const state = tag === null ? null : `numbers ${tag} ${revision}`;
    return {
      scope, state: state === byItself ? null : state,
      draw: async (says, signal) => {
        let same = false;
        const { answer: values } = await pressedQuery(newTurns(), () =>
          computeWidgetValues(scope, map, layers, [], undefined, signal, (settled) => { same = settled; }), () => undefined, signal);
        // A card whose layer is gone stays the same; any other error is a failure.
        if (same) says("settled");
        else if (values.widgets.some((card) => "error" in card && card.errorCode !== "widget_layer_missing")) says("unfinished");
        return { values, tag, revision, state };
      },
    };
  };
  const lookAnew = async (signal: AbortSignal) => {
    const standing = await taggedPublication(token, signal);
    return standing?.publication.map.widgetsPublished ? found(standing) : null;
  };
  for (;;) {
    const standing = await taggedPublication(token, signal);
    if (!standing?.publication.map.widgetsPublished) return null;
    const here = numbersTag(standing.tag), from = countedFrom(standing.publication.map.widgets, standing.publication.layers);
    // A tag's name can be told from the view's. Only what is known to stay the
    // same is confirmed at once; the rest is counted, and judged with it.
    if (here !== null && holds?.(here) && knownSettled(from.layers, from.fields)) return { values: null, tag: here };
    const counting = await drawPublication(`numbers ${token}`, found(standing), lookAnew, end, signal);
    if (!counting) continue;
    const { value: { values, tag, revision, state }, outcome } = counting;
    // Who waited for numbers that are not for them has them counted anew.
    if (counting.joined && !answersOthers(outcome)) {
      if (outcome === "moves") byItself = state;
      continue;
    }
    // Judged again by the map as it stands now, for each who waited: the owner
    // may have taken back the map, its cards or a dataset, or changed a query.
    const current = resolvePublication(token);
    if (!current || revisionOf(current) !== revision) continue;
    const kept = outcome === "settled" && tag !== null && numbersTag(tagOf(current)) === tag ? tag : null;
    return { values: kept !== null && holds?.(kept) ? null : values, tag: kept };
  }
}

/** Numbers as they were counted, and what state of the map they are of. */
interface Counted { values: WidgetValues; tag: string | null; revision: string; state: string | null }
