import { resolveBoolean } from "@/lib/settings/resolver";

/** Whether public access is paused: DEZFIL_PAUSE_PUBLIC_ACCESS, set when the
 * server starts and held for the life of the process. */
export function publicAccessPaused(): boolean {
  return resolveBoolean("pausePublicAccess");
}
