import type { DeletionPreview } from "./deletion-client";

/** Who loses access to shared work: the words that stand out, and the rest of
 * the sentence. `people` counts the reader too. None where nobody does. */
export function whoLosesAccess({ people, you }: Pick<DeletionPreview, "people" | "you">): { who: string; rest: string } | null {
  const others = people - (you ? 1 : 0);
  const counted = `${others} other ${others === 1 ? "person" : "people"}`;
  const rest = " to shared work.";
  if (you) return { who: others > 0 ? `You and ${counted} lose access` : "You lose access", rest };
  return others > 0 ? { who: `${counted} ${others === 1 ? "loses" : "lose"} access`, rest } : null;
}

/** What becomes of the published maps; none where nothing is published. */
export function linksThatEnd({ publishedLinks: links }: Pick<DeletionPreview["totals"], "publishedLinks">): string | null {
  return links > 0 ? `${links} published ${links === 1 ? "link stops" : "links stop"} working.` : null;
}

export const ownsNothing = ({ totals }: Pick<DeletionPreview, "totals">): boolean => Object.values(totals).every((count) => count === 0);

/**
 * What the window speaks of. An invitation is only that as long as nothing
 * but the invitation goes, which the server says: the invited owner of an
 * instance that took over older work owns that work. Until the answer comes
 * the list's own knowledge decides the name.
 */
export function speaksOfInvitation(invited: boolean, preview: DeletionPreview | null): boolean {
  return preview ? preview.invited && ownsNothing(preview) : invited;
}

/** The window's first sentence, once the server has said what goes. */
export function whatGoes(preview: DeletionPreview, external: boolean): string {
  if (speaksOfInvitation(preview.invited, preview)) {
    return `${external ? "They can no longer sign in with this invitation." : "Their sign-in link stops working."} Nothing else is lost.`;
  }
  return ownsNothing(preview) ? "The account owns nothing, so only the account itself goes. This cannot be undone."
    : "Everything the account owns is deleted with it. This cannot be undone.";
}

/** The other way: what leaves the person's work with the team. An invitation
 * that owns work may still be open, and then it is not deactivated yet. */
export const keepWords = (deactivated: boolean): string =>
  `To keep this person’s work for the team, ${deactivated ? "leave the account deactivated" : "deactivate the account instead"}.`;
