import { drawingTag, namedInputs } from "@/lib/layer-drawing";
import { boundedEvaluation } from "@/lib/query/bounded";
import { resolvedPublicationNamespace } from "@/lib/query/namespace";
import { currentPublishedTile } from "@/lib/tiles/published";
import { publishedFrame } from "./published-frame";
import type { PublicationScope, resolvePublication } from "./publication-scope";

/**
 * What a published map's answer is made from, as the entity tag it goes out
 * under. A browser that holds the answer names the tag, and is told nothing
 * changed before a layer is drawn: no query of the map runs for it.
 *
 * The tag names every input and is made afresh for each request:
 *  - what draws it, and within which limits (layer-drawing.ts);
 *  - the link. A tag of one link says nothing at another, though both show
 *    the same map;
 *  - all of the answer that no data decides (published-frame.ts), as it would
 *    go out now, so this instance's basemaps are in it, and what an answer
 *    does not show, such as when the map was last saved, is not;
 *  - every layer as stored, with the map's timeline and widgets, which decide
 *    the fields carried and the filters left to the page;
 *  - the datasets the map's own SQL names, each with the data behind it now.
 *    Another dataset of the owner's is no input: the names are resolved
 *    again whenever one is added, renamed or taken away;
 *  - the tiles a layer over the limits is drawn from.
 *
 * What moves by itself has no place here: a map whose query reads the clock
 * or draws random rows is never answered with a tag, nor is one with a layer
 * that failed or whose tiles are being prepared (publish-service.ts).
 */
type Publication = NonNullable<ReturnType<typeof resolvePublication>>;

/** The tag as things stand. Null when it cannot be told: the names the map's
 * SQL binds are not resolved, or a dataset's owner is going. */
export function publicationTag({ map, layers, publishedTheme, viewerControls, scope }: Publication): string | null {
  const namespace = resolvedPublicationNamespace(scope);
  const names = namespace && namedInputs(namespace);
  return names && drawingTag([
    scope.token,
    publishedFrame(map, layers, publishedTheme, viewerControls, scope.token),
    layers,
    [map.timeline, map.widgets, map.widgetsPublished],
    layers.map((layer) => currentPublishedTile(scope.token, layer.id, null)?.etag ?? null),
    ...names,
  ]);
}

/** Whether the names the map's SQL binds are known without an evaluation: not
 * when nothing asked since the server started, or since the owner's datasets
 * changed. */
export function publicationNamesResolved(scope: PublicationScope): boolean {
  return resolvedPublicationNamespace(scope) !== null;
}

/** Resolve them. The map's SQL is read for it, never run. */
export async function resolvePublicationNames(scope: PublicationScope, signal?: AbortSignal): Promise<void> {
  await boundedEvaluation(async () => {}, { scope, signal });
}
