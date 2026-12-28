import { ApiError } from "@/lib/api/errors";
import type { ConfirmationWords, SubjectPeers } from "@/lib/api/operation-metadata";
import { valuesAt } from "./action-metadata";

/**
 * How a question names the thing it is about: by its name alone where that
 * can mean nothing else, and with its id beside the name otherwise. The id
 * goes only on proof. A list that can't be read, one that doesn't hold the
 * thing itself, or a second entry that reads the same keeps it.
 *
 * A name alone can come to mean something else while the question waits. So
 * each one that stood without its id is kept with the question, and read once
 * more before an approved action runs.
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

/** A name that stood in a question without its id, and where it is read. */
export interface BareName { name: string; path: string; at: string }

export async function subjectName({ peers, name: at }: ConfirmationWords["subject"], subject: { id: string; name: string; path: string; read: unknown }, askedOn: string | null, read: Read): Promise<{ text: string; bare: BareName[] }> {
  const withId = (id: string, name: string) => `${name} (${id})`;
  const own = (alone: boolean) => alone ? { text: subject.name, bare: [{ name: subject.name, path: subject.path, at }] } : { text: withId(subject.id, subject.name), bare: [] };
  if (!peers) return own(false);
  if (!peers.of) return own(standsAlone(await listed(peers, read), subject.id, subject.name));
  // A thing inside another one is compared there, and names that other one
  // too when the question was asked somewhere else.
  const holder = valuesAt(subject.read, peers.of.id)[0];
  if (typeof holder !== "string" || !holder) return own(false);
  const path = peers.path.replace(`{${peers.of.id}}`, encodeURIComponent(holder));
  const body = await read(path);
  const inside = own(standsAlone(valuesAt(body, peers.collection)[0], subject.id, subject.name));
  const holderName = valuesAt(body, peers.of.name)[0];
  if (holder === askedOn || typeof holderName !== "string" || !holderName) return inside;
  const alone = standsAlone(await listed(peers.of.peers, read), holder, holderName);
  return { text: `${inside.text} in ${alone ? holderName : withId(holder, holderName)}`,
    bare: alone ? [...inside.bare, { name: holderName, path, at: peers.of.name }] : inside.bare };
}

/** Refuses an approved action whose question named something that is called
 * something else by now: the person agreed to a name, and it may be another
 * thing's. One that is gone is left to the action, which will not find it. */
export async function requireSameNames(bare: readonly BareName[], get: (path: string) => Promise<Response>): Promise<void> {
  for (const { name, path, at } of bare) {
    const response = await get(path);
    if (response.status === 404) continue;
    if (!response.ok) throw new ApiError("internal", "What this question names could not be read, so nothing was started. Send a new message.", 502);
    if (valuesAt(await response.json(), at)[0] !== name) throw new ApiError("assistant_target_renamed", `“${name}” was renamed after this was asked, so nothing ran. Send a new message.`, 409);
  }
}
