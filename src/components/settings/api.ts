import { readApiFailure } from "@/components/api";
import { serverUnreachable } from "@/components/failure-copy";
import { readJson } from "@/components/read-failure";
import { WriteRefusal } from "./save-unit";

/** Whether a change was kept since this was asked last. Pages that were
 * fetched ahead of their opening then say what was so before it. */
let changed = false;
export function takeChanged(): boolean {
  const was = changed;
  changed = false;
  return was;
}

export async function accountRequest<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const answer = await readJson<T>("complete this request", url, { method, cache: "no-store",
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
  if (method !== "GET") changed = true;
  return answer;
}
export function failureMessage(error: unknown): string {
  return error instanceof Error ? error.message : serverUnreachable("complete this request");
}

/** The server asks for the current password also where a wrong one was sent.
 * A form that held one says what is so of it, to the person whose account it
 * is and who is signed in to it. */
export function currentPasswordRefusal(failure: unknown, sent: string): unknown {
  return sent && failure instanceof WriteRefusal && failure.code === "current_password_required"
    ? new WriteRefusal(failure.code, "This is not your current password.", failure.status) : failure;
}

/** A card's write: a refusal keeps its code and status, so the card can
 * tell a row's problem from the card's, and a lost connection from both. */
export async function settingsWrite<T>(url: string, method: string, body: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { method, cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch { throw new Error(serverUnreachable("complete this request")); }
  if (!response.ok) {
    const failure = await readApiFailure(response);
    throw new WriteRefusal(failure.code, failure.message, response.status);
  }
  changed = true;
  return response.json() as Promise<T>;
}
