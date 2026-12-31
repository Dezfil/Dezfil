import type { MapWithLayers } from "@/lib/metadata/maps";
import { changedBetween } from "@/lib/edit-basis";
import { acceptedDocumentFacts } from "../accepted-document-facts";
import { saverOf } from "../document-states/saver";
import { typedKnown } from "../unsaved-note";
import type { BuilderDrafts } from "./builder-drafts";
import { typedOver } from "./unsaved/typed-over";

/**
 * Whether the page goes on with the map as it was read again while changes
 * that failed stand on it. A save proves by its revision that nobody was
 * faster; a read does not, and what stands on the page would be sent over
 * somebody's work with the revision it brings. So the page stops there, as at
 * a refused save, where somebody else saved the map or may have, or where it
 * now holds another value for what a failed change sets. That it was moved
 * alone is no such save. An open editor holds what the map was too, and stops
 * the page with somebody else's save. Only the assistant's own turn is the
 * reader's newer word: it takes the place of the failed change. A field that
 * saves when it is left holds one part of the map: text typed there stops the
 * page wherever that part is another one now, whoever changed it.
 */
export function goesOnWith(read: MapWithLayers, { drafts, known, reader, assistant = false }: {
  drafts: BuilderDrafts;
  /** The map as this page last knew it stored. */
  known: MapWithLayers | null;
  /** The signed-in person's SQL name. */
  reader: string | null;
  assistant?: boolean;
}): boolean {
  if (!known) return true;
  if (typedOver(known, read)) return false;
  if (!(drafts.keepsAny || typedKnown())) return true;
  const now = acceptedDocumentFacts(read), was = acceptedDocumentFacts(known);
  const { content, place } = changedBetween(was.editRevision ?? "", now.editRevision ?? "");
  if (reader !== null && ((content && place) || saverOf(now, was, reader).kind === "other")) return false;
  if (!drafts.keepsAny) return true;
  if (!drafts.crossed(known, read)) return true;
  if (assistant) drafts.overtake(known, read);
  return assistant;
}
