import { ApiError } from "@/lib/api/errors";
import type { ConfirmationWords, SubjectPeers } from "@/lib/api/operation-metadata";
import { isAdminRequest } from "@/lib/auth/request-policy";
import { valuesAt } from "./action-metadata";
import { shortWords } from "./short-words";

/**
 * How a question names the thing it is about: by its name alone where that
 * can mean nothing else, and with its id beside the name otherwise. The id
 * goes only on proof. A list that can't be read, one that doesn't hold the
 * thing itself, or a second entry that reads the same keeps it, and so does a
 * name too long to be shown whole.
 *
 * A name alone can come to mean something else while the question waits. So
 * each one that stood without its id is kept with the question, and read once
 * more before an approved action runs.
 */
type Read = (path: string) => Promise<unknown>;

/** A name as a person sees it: two that differ only in spaces, or in
 * characters that draw nothing, are one name on a card. */
const seen = (name: string) => name.normalize("NFC").replace(/[\p{Cf}\p{DI}\u2800]|(?!\s)\p{Cc}/gu, "").replace(/\s+/gu, " ").trim();
/** What a question says between a layer and the map it is on. */
const ON = " in ";

const named = (list: unknown[], name: string, at = "name") => list.filter((entry) => { const other = valuesAt(entry, at)[0]; return typeof other === "string" && seen(other) === seen(name); });
function standsAlone(list: unknown, id: string, name: string, at?: string): boolean {
  if (!Array.isArray(list)) return false;
  const called = named(list, name, at);
  return called.length === 1 && valuesAt(called[0], "id")[0] === id;
}
const listed = async ({ path, collection }: Pick<SubjectPeers, "path" | "collection">, read: Read) => valuesAt(await read(path), collection)[0];

/** Whether words such as "Roads in Tram lines" can be read as a thing on
 * something else than `on`: wherever they can be parted, the rest may be the
 * name of another one. */
function partsElsewhere(words: string, holders: unknown, on: string | null): boolean {
  const whole = seen(words);
  for (let at = whole.indexOf(ON); at >= 0; at = whole.indexOf(ON, at + 1)) {
    if (!Array.isArray(holders) || named(holders, whole.slice(at + ON.length)).some((entry) => valuesAt(entry, "id")[0] !== on)) return true;
  }
  return false;
}

/** A name that stood in a question without its id, and where it is read: in
 * the answer itself, or in the entry of its list that has this id. */
export interface BareName { name: string; path: string; at: string; entry?: { collection: string; id: string } }

export async function subjectName({ peers, name: at, collection }: ConfirmationWords["subject"], subject: { id: string; name: string; path: string; read: unknown }, askedOn: string | null, read: Read): Promise<{ text: string; bare: BareName[] }> {
  const withId = (id: string, name: string) => seen(name) ? `${shortWords(name)} (${id})` : id;
  const whole = (name: string) => seen(name) !== "" && shortWords(name) === name;
  const own = (alone: boolean) => alone && whole(subject.name) ? { text: subject.name, bare: [{ name: subject.name, path: subject.path, at, ...(collection === undefined ? {} : { entry: { collection, id: subject.id } }) }] } : { text: withId(subject.id, subject.name), bare: [] };
  if (!peers) return own(false);
  if (!peers.of) return own(standsAlone(await listed(peers, read), subject.id, subject.name));
  // A thing inside another one is compared there, and names that other one
  // too when the question was asked somewhere else.
  const holder = valuesAt(subject.read, peers.of.id)[0];
  if (typeof holder !== "string" || !holder) return own(false);
  const pathOf = (id: string) => peers.path.replace(`{${peers.of!.id}}`, encodeURIComponent(id));
  const path = pathOf(holder), body = await read(path);
  const inside = own(standsAlone(valuesAt(body, peers.collection)[0], subject.id, subject.name, peers.entry));
  const holderName = valuesAt(body, peers.of.name)[0];
  if (holder === askedOn || typeof holderName !== "string" || !holderName) {
    const unclear = inside.bare.length > 0 && seen(subject.name).includes(ON) && partsElsewhere(subject.name, await listed(peers.of.peers, read), null);
    return unclear ? own(false) : inside;
  }
  const holders = await listed(peers.of.peers, read);
  const alone = whole(holderName) && standsAlone(holders, holder, holderName);
  const on = alone ? holderName : withId(holder, holderName), both = `${inside.text}${ON}${on}`;
  const bareHolder = alone ? [{ name: holderName, path, at: peers.of.name }] : [];
  // With no id at all, the two names together must not be what something else
  // is called: a thing where the question was asked, or one parted otherwise.
  if (alone && inside.bare.length > 0) {
    const local = askedOn === null ? [] : valuesAt(await read(pathOf(askedOn)), peers.collection)[0];
    if (!Array.isArray(local) || named(local, both, peers.entry).length > 0 || partsElsewhere(both, holders, holder)) return { text: `${withId(subject.id, subject.name)}${ON}${on}`, bare: bareHolder };
  }
  return { text: both, bare: [...inside.bare, ...bareHolder] };
}

/** Refuses an approved action whose question named something that is called
 * something else by now: the person agreed to a name, and it may be another
 * thing's. One that is gone is left to the action, which will not find it,
 * and so is one in a list for admins alone where the person is none by now:
 * the action asks for an admin as well, and says so. */
export async function requireSameNames(bare: readonly BareName[], get: (path: string) => Promise<Response>): Promise<void> {
  for (const { name, path, at, entry } of bare) {
    const response = await get(path);
    if (response.status === 404 || (response.status === 403 && isAdminRequest(path))) continue;
    if (!response.ok) throw new ApiError("internal", "What this question names could not be read, so nothing was started. Send a new message.", 502);
    let now: unknown = await response.json();
    if (entry) {
      const list = valuesAt(now, entry.collection)[0];
      now = Array.isArray(list) ? list.find((one) => valuesAt(one, "id")[0] === entry.id) : undefined;
      if (now === undefined) continue;
    }
    if (valuesAt(now, at)[0] !== name) throw new ApiError("assistant_target_renamed", `“${name}” was renamed after this was asked, so nothing ran. Send a new message.`, 409);
  }
}
