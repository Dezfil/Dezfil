import { failureKind, type FailureFacts } from "../read-failure";
import { HAPPENED } from "../what-happened";

/** Where a published page stands with its map: it reads it, has it, was told
 * that there is none or that public access is paused, or could not read it. */
export type MapRead = { is: "loading" } | { is: "ok" } | { is: "gone" } | { is: "paused" } | { is: "failed"; says?: string };

export const READING = { is: "loading" } as const satisfies MapRead;
export const OPEN = { is: "ok" } as const satisfies MapRead;

/**
 * Where the page stands once a read has failed. That the map is gone, and
 * that public access is paused, counts whenever the server says it. Any other
 * failure leaves a map that is there where it is. A preview is read by
 * somebody signed in, who may be signed out by now.
 */
export function afterFailedRead(before: MapRead, facts: FailureFacts | undefined, preview: boolean): MapRead {
  if (facts?.status === 404) return { is: "gone" };
  if (facts?.code === "public_access_paused") return { is: "paused" };
  if (before.is === "ok") return before;
  return { is: "failed", says: preview && facts?.status === 401 ? "Sign in again to preview this map." : HAPPENED[failureKind(facts)] };
}
