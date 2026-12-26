import { PAUSE_STEPS_URL } from "@/lib/docs-site";
import { linkAddress } from "@/lib/operator-links";
import type { PublishedPause } from "@/lib/publish/published-pause";
import { publicAccessPaused } from "./public-pause";

const ADMIN_SENTENCE = "Visitors see “Map unavailable” until the pause is lifted.";
const MEMBER_SENTENCE = "Visitors see “Map unavailable” until the person who runs this server lifts the pause.";
const LINK_TEXT = "How to lift the pause";

const words = (raw: string | undefined) => raw?.trim().replace(/\s+/g, " ") || null;

/** What the signed-in person reads about the pause, or null while public
 * access is open. The operator's note and link are an admin's: whoever
 * cannot lift the pause gets the plain sentence and no link. */
export function pauseNotice(isAdmin: boolean): PublishedPause | null {
  if (!publicAccessPaused()) return null;
  if (!isAdmin) return { sentence: MEMBER_SENTENCE, link: null };
  const own = linkAddress(process.env.DEZFIL_PAUSE_LINK);
  return {
    sentence: words(process.env.DEZFIL_PAUSE_NOTE) ?? ADMIN_SENTENCE,
    // The operator's words name the operator's page, never the built-in one.
    link: own ? { label: words(process.env.DEZFIL_PAUSE_LINK_TEXT) ?? LINK_TEXT, href: own } : { label: LINK_TEXT, href: PAUSE_STEPS_URL },
  };
}
