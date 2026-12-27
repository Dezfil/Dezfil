import { publishedFramingPolicy } from "@/lib/auth/published-framing";
import { drawingTag, holdsDrawing, namedInputs } from "@/lib/layer-drawing";
import { boundedEvaluation } from "@/lib/query/bounded";
import { publicationRevision, resolvedPublicationNamespace } from "@/lib/query/namespace";
import { currentPublishedTile } from "@/lib/tiles/published";
import { publishedFrame } from "./published-frame";
import { publishedPage } from "./published-page";
import { resolvePublication, type PublicationScope } from "./publication-scope";
import { together } from "./shared-drawing";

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
 *  - the tiles a layer over the limits is drawn from;
 *  - what the page around the map is made from, and which sites may frame it.
 *
 * So it names the state of the whole published map, hidden layers and the
 * numbers of the cards on them included. The numbers the map opens with go out
 * under the same state's tag with an ending of their own (opening-numbers.ts),
 * and while the view is confirmed by a tag, the numbers under that very tag
 * stand, and so does the page as it was then. Numbers and a page from under
 * another tag do not, though the view now has a tag again.
 *
 * What moves by itself has no place here: a map whose query reads the clock
 * or draws random rows is never answered with a tag, nor is one with a layer
 * that failed or whose tiles are being prepared (publish-service.ts).
 */
type Publication = NonNullable<ReturnType<typeof resolvePublication>>;

/** The tag as things stand. Null when it cannot be told: the names the map's
 * SQL binds are not resolved, or a dataset's owner is going. */
export function publicationTag(publication: Publication): string | null {
  const { map, layers, publishedTheme, viewerControls, scope } = publication;
  const namespace = resolvedPublicationNamespace(scope);
  const names = namespace && namedInputs(namespace);
  return names && drawingTag([
    scope.token,
    publishedFrame(map, layers, publishedTheme, viewerControls, scope.token),
    layers,
    [map.timeline, map.widgets, map.widgetsPublished],
    layers.map((layer) => currentPublishedTile(scope.token, layer.id, null)?.etag ?? null),
    [publishedPage(publication), publishedFramingPolicy()],
    ...names,
  ]);
}

/** A snapshot's revision with what its mounts are resolved from: a change of
 * the owner's reach, or of the map's SQL, retires what was made from it. */
export function revisionOf(publication: Publication): string {
  return JSON.stringify([publication.revision, publicationRevision(publication.scope)]);
}

/** Whether a reader named this tag as what they hold; null for one who named
 * none. */
export type Holds = ((tag: string) => boolean) | null;
export function holdsOf(request: Request): Holds {
  return request.headers.has("if-none-match") ? (tag) => holdsDrawing(request, { tag }) : null;
}

/** The tag where making it may fail: an answer whose tag cannot be made goes out
 * without one, and says itself what is wrong. */
export function tagOf(publication: Publication): string | null {
  try { return publicationTag(publication); } catch { return null; }
}

/** What a link shows, and the tag of its state. */
export interface Tagged { publication: Publication; tag: string | null }

/** What a link shows, as things stand, with its tag. Null for a link that
 * shows no map. The names the map's SQL binds are resolved first when nothing
 * asked for them since the server started, or since the owner's datasets
 * changed: the SQL is read for it, never run, and once for all who ask. Where
 * the SQL changed meanwhile, those who waited have the new names resolved
 * together too. */
export async function taggedPublication(token: string, signal?: AbortSignal): Promise<Tagged | null> {
  for (let told = true; ;) {
    const publication = resolvePublication(token);
    if (!publication) return null;
    const { scope } = publication;
    // Without them the answer goes out as it is, only without a tag.
    if (!told || resolvedPublicationNamespace(scope) !== null) return { publication, tag: tagOf(publication) };
    told = await together(`names ${token} ${publicationRevision(scope)}`, (signal) => resolveNames(scope, signal), signal).then(() => true, () => false);
  }
}

async function resolveNames(scope: PublicationScope, signal: AbortSignal): Promise<void> {
  await boundedEvaluation(async () => {}, { scope, signal, again: true });
}
