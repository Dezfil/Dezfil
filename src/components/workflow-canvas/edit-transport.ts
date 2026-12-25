import { readApiError } from "../api";
import { serverUnreachable } from "../failure-copy";

export const UNCONFIRMED_EDIT = "Couldn't confirm the change was saved.";
export type EditAnswer =
  | { ok: true; body: unknown }
  | { ok: false; refused: { code: string; message: string; status: number } }
  | { ok: false; failed: string };

/** Every completed transport outcome is a value, including a successful
 * header whose body could not be read. Structural callers share this road. */
export async function editCall(path: string, init: RequestInit, action: string, request: typeof fetch = fetch): Promise<EditAnswer> {
  let response: Response;
  try {
    response = await request(path, { ...init, headers: { "content-type": "application/json", ...Object.fromEntries(new Headers(init.headers)) }, cache: "no-store" });
  } catch {
    return { ok: false, failed: serverUnreachable(action) };
  }
  if (response.ok) {
    try { return { ok: true, body: await response.json() }; }
    catch { return { ok: false, failed: UNCONFIRMED_EDIT }; }
  }
  if (response.status >= 400 && response.status < 500) {
    const body = (await response.clone().json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
    return { ok: false, refused: { code: body.error?.code ?? "invalid_request", message: body.error?.message ?? (await readApiError(response)), status: response.status } };
  }
  return { ok: false, failed: await readApiError(response) };
}
