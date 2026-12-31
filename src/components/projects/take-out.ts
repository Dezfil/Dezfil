import type { RemovalPreview } from "@/lib/project-removal";
import { readApiError, readApiFailure } from "../api";
import { serverUnreachable } from "../failure-copy";
import { membershipBody } from "./filing-intent";
import { changedWords, goneWords, TOO_LATE, type TakeOutPlace, type TakeOutSubject } from "./take-out-model";

/** The requests behind taking something out of a project, and back in. */

async function send(path: string, doing: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(path, init).catch(() => { throw new Error(serverUnreachable(doing)); });
  if (response.ok) return response;
  throw response;
}
const post = (method: string, body: unknown): RequestInit =>
  ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** What taking it out would do, as far as this person may know. */
export async function readRemoval(subject: TakeOutSubject, projectId: string): Promise<RemovalPreview> {
  const asked = new URLSearchParams({ kind: subject.kind, item: subject.id });
  try {
    return await (await send(`/api/projects/${encodeURIComponent(projectId)}/members/removal?${asked}`, "check what uses it", { cache: "no-store" })).json() as RemovalPreview;
  } catch (refused) {
    if (!(refused instanceof Response)) throw refused;
    throw new Error(refused.status === 404 ? goneWords(subject.kind) : await readApiError(refused));
  }
}

const REMOVE = { map: "removeMaps", workflow: "removeRecipes", dataset: "removeTables" } as const;

/** It is out, with the receipt that puts it back where this person may; or
 * why it did not go. */
export type TakenOut = { out: true; receipt: string | null } | { out: false; refusal: string };

/** Takes it out of the one project that was asked about. The version is the
 * one the question was asked about too: an edit since then stops the change,
 * and the next press goes out with the version there is. */
export async function takeOut(subject: TakeOutSubject, place: TakeOutPlace, { item }: RemovalPreview): Promise<TakenOut> {
  const bases: Record<string, string> = item.kind !== "dataset" && item.editRevision ? { [`${item.kind}:${item.id}`]: item.editRevision } : {};
  try {
    const answer = await send(`/api/projects/${encodeURIComponent(place.id)}/members`, "take it out",
      post("PATCH", membershipBody({ members: { [REMOVE[subject.kind]]: [subject.id] }, bases })));
    const { undo = [] } = await answer.json().catch(() => ({})) as { undo?: { id: string; receipt: string }[] };
    return { out: true, receipt: undo.find((entry) => entry.id === subject.id)?.receipt ?? null };
  } catch (refused) {
    if (!(refused instanceof Response)) return { out: false, refusal: refused instanceof Error ? refused.message : serverUnreachable("take it out") };
    if (refused.status === 404) return { out: false, refusal: goneWords(subject.kind) };
    const { code, message } = await readApiFailure(refused);
    return { out: false, refusal: code === "stale_revision" ? changedWords(subject.kind) : message };
  }
}

/** Puts it back by its receipt. Answers why it is not back, or null. */
export async function putBack(projectId: string, receipt: string): Promise<{ refusal: string; over: boolean } | null> {
  try {
    await send(`/api/projects/${encodeURIComponent(projectId)}/members/undo`, "put it back", post("POST", { receipt }));
    return null;
  } catch (refused) {
    if (!(refused instanceof Response)) return { refusal: refused instanceof Error ? refused.message : serverUnreachable("put it back"), over: false };
    // Moved since, not theirs to add any more, or gone: another press changes
    // nothing, and which of these it was is not for the page to tell.
    return [403, 404, 409].includes(refused.status) ? { refusal: TOO_LATE, over: true } : { refusal: (await readApiFailure(refused)).message, over: false };
  }
}
