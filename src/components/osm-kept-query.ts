"use client";

import type { AreaSemantics } from "@/lib/overture/query";
import { onPrivateReset, privateStateOpen } from "./auth/private-state";
import { queryTyped, type OsmDisclosure } from "./osm-disclosure";

/**
 * An OpenStreetMap query that somebody writes, kept in the page's memory and
 * not in the window that shows it.
 *
 * However the window closes, the text is there when it opens again at the same
 * place, a map or the Data page, with the name of the tables and the tags of
 * the form it was begun from. It goes once it is imported, with Cancel or
 * Regenerate from form, and with the account. The form by itself is not kept:
 * nothing in it was written by hand.
 */
export interface OsmWork {
  disclosure: OsmDisclosure;
  entries: string[];
  semantics: AreaSemantics;
  name: string;
  nameEdited: boolean;
}

const kept = new Map<string, OsmWork>();
onPrivateReset(() => kept.clear());

export const osmWorkAt = (place: string): OsmWork | null => kept.get(place) ?? null;

export function keepOsmWork(place: string, work: OsmWork): void {
  if (queryTyped(work.disclosure) && privateStateOpen()) kept.set(place, work);
  else kept.delete(place);
}

/** The query is imported. One that was changed since is another one. */
export function osmQueryImported(place: string, ql: string | null): void {
  const { disclosure } = kept.get(place) ?? {};
  if (disclosure && disclosure.custom === ql && !(disclosure.open && queryTyped({ ...disclosure, custom: null }))) kept.delete(place);
}
