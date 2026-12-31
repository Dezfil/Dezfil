import { isDeletedActor } from "@/lib/account-actor";
import { changedBetween } from "@/lib/edit-basis";
import type { LastChange } from "../sharing/LastChanged";
import { firstName } from "../sharing/people";

/** What a page shows and a person changes, as its cards call it. */
export type DocumentNoun = "map" | "workflow";

/** Who saved the newer version, as far as it can be told. */
export type Saver = { kind: "other"; name: string } | { kind: "reader" } | { kind: "unknown" };

/** A document's last change, with the version it left. */
export type Changed = LastChange & { editRevision?: string | null };

/** `held` is the last change the page knows of: a document that moved on
 * without a newer one moved on with nobody's save. Where it was moved or
 * handed over too, whoever changed it last may have done no more than that,
 * and then nobody is named. */
export function saverOf(later: Changed | null | undefined, held: Changed | null, reader: string | null): Saver {
  const by = later?.lastChangedBy;
  const same = !!later?.lastChangedAt && later.lastChangedAt === held?.lastChangedAt;
  const placed = !!later?.editRevision && !!held?.editRevision && changedBetween(held.editRevision, later.editRevision).place;
  if (!by || same || placed || isDeletedActor(by)) return { kind: "unknown" };
  return by.sqlName === reader ? { kind: "reader" } : { kind: "other", name: firstName(by.name) };
}

/** That somebody was faster, and which version a reload brings. */
export function saverWords(saver: Saver, noun: DocumentNoun): { title: string; version: string } {
  if (saver.kind === "other") return { title: `${saver.name} saved a newer version of this ${noun}`, version: `You get the version ${saver.name} saved.` };
  if (saver.kind === "reader") return { title: `You saved a newer version of this ${noun} somewhere else`, version: "You get the version you saved somewhere else." };
  return { title: `A newer version of this ${noun} was saved`, version: "You get the saved version." };
}
