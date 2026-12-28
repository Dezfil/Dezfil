import type { ConfirmationWords, SubjectPeers } from "@/lib/api/operation-metadata";
import { valuesAt } from "./action-metadata";

/**
 * How a question names the thing it is about: by its name alone where that
 * can mean nothing else, and with its id beside the name otherwise. The id
 * goes only on proof. A list that can't be read, one that doesn't hold the
 * thing itself, or a second entry that reads the same keeps it.
 */
type Read = (path: string) => Promise<unknown>;

/** A name as a person sees it: two that differ only in spaces, or in
 * characters that draw nothing, are one name on a card. */
const seen = (name: string) => name.normalize("NFC").replace(/\p{Cf}/gu, "").replace(/\s+/gu, " ").trim();

function standsAlone(list: unknown, id: string, name: string): boolean {
  if (!Array.isArray(list)) return false;
  const called = list.filter((entry) => { const other = valuesAt(entry, "name")[0]; return typeof other === "string" && seen(other) === seen(name); });
  return called.length === 1 && valuesAt(called[0], "id")[0] === id;
}
const listed = async ({ path, collection }: Pick<SubjectPeers, "path" | "collection">, read: Read) => valuesAt(await read(path), collection)[0];

export async function subjectName({ peers }: ConfirmationWords["subject"], subject: { id: string; name: string; read: unknown }, askedOn: string | null, read: Read): Promise<string> {
  const named = (id: string, name: string, alone: boolean) => alone ? name : `${name} (${id})`;
  if (!peers) return named(subject.id, subject.name, false);
  if (!peers.of) return named(subject.id, subject.name, standsAlone(await listed(peers, read), subject.id, subject.name));
  // A thing inside another one is compared there, and names that other one
  // too when the question was asked somewhere else.
  const holder = valuesAt(subject.read, peers.of.id)[0];
  if (typeof holder !== "string" || !holder) return named(subject.id, subject.name, false);
  const body = await read(peers.path.replace(`{${peers.of.id}}`, encodeURIComponent(holder)));
  const own = named(subject.id, subject.name, standsAlone(valuesAt(body, peers.collection)[0], subject.id, subject.name));
  const holderName = valuesAt(body, peers.of.name)[0];
  if (holder === askedOn || typeof holderName !== "string" || !holderName) return own;
  return `${own} in ${named(holder, holderName, standsAlone(await listed(peers.of.peers, read), holder, holderName))}`;
}
