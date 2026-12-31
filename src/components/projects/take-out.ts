import type { RemovalPreview } from "@/lib/project-removal";
import { readApiError, readApiFailure } from "../api";
import { serverUnreachable } from "../failure-copy";
import { membershipBody } from "./filing-intent";
import type { TakeOutPlace, TakeOutSubject } from "./take-out-model";

/** The requests behind taking something out of a project, and back in. */

const NOT_THERE = "It isn’t in this project any more. Nothing was changed.";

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
    throw new Error(refused.status === 404 ? NOT_THERE : await readApiError(refused));
  }
}

const REMOVE = { map: "removeMaps", workflow: "removeRecipes", dataset: "removeTables" } as const;

export interface TakenOut {
  /** The projects it is out of now. */
  projectIds: string[];
  /** The receipt that puts it back, where this person may. */
  receipt: string | null;
  /** Why it is still in the others. */
  refusal: string | null;
}

/** An edit since the question was asked stops the change, though it is not
 * what was asked about: the next press goes out with the version there is. */
async function stillThere(refused: Response, { kind }: TakeOutSubject): Promise<string> {
  if (refused.status === 404) return NOT_THERE;
  const { code, message } = await readApiFailure(refused);
  return code === "stale_revision" ? `The ${kind} was changed a moment ago and is still in the project. Try again.` : message;
}

/** Takes it out of each project of the place. The version is the one the
 * question was asked about. */
export async function takeOut(subject: TakeOutSubject, place: TakeOutPlace, { item }: RemovalPreview): Promise<TakenOut> {
  const done: string[] = [];
  let receipt: string | null = null;
  const bases: Record<string, string> = item.kind !== "dataset" && item.editRevision ? { [`${item.kind}:${item.id}`]: item.editRevision } : {};
  for (const projectId of place.ids) {
    try {
      const answer = await send(`/api/projects/${encodeURIComponent(projectId)}/members`, "take it out",
        post("PATCH", membershipBody({ members: { [REMOVE[subject.kind]]: [subject.id] }, bases })));
      const { undo = [] } = await answer.json().catch(() => ({})) as { undo?: { id: string; receipt: string }[] };
      receipt = undo.find((entry) => entry.id === subject.id)?.receipt ?? null;
      done.push(projectId);
    } catch (refused) {
      const refusal = refused instanceof Response ? await stillThere(refused, subject)
        : refused instanceof Error ? refused.message : serverUnreachable("take it out");
      return { projectIds: done, receipt: null, refusal };
    }
  }
  return { projectIds: done, receipt: place.ids.length === 1 ? receipt : null, refusal: null };
}

/** Puts it back by its receipt. Answers why it is not back, or null. */
export async function putBack(projectId: string, receipt: string): Promise<{ refusal: string; over: boolean } | null> {
  try {
    await send(`/api/projects/${encodeURIComponent(projectId)}/members/undo`, "put it back", post("POST", { receipt }));
    return null;
  } catch (refused) {
    if (!(refused instanceof Response)) return { refusal: refused instanceof Error ? refused.message : serverUnreachable("put it back"), over: false };
    // Moved since, not theirs to add any more, or gone: another press changes nothing.
    const over = refused.status === 409 || refused.status === 403 || refused.status === 404;
    return { refusal: (await readApiFailure(refused)).message, over };
  }
}
