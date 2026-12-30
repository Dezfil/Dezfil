/** Who is being deleted, as a sentence speaks of them: a person who never
 * signed in has an invitation, everybody else an account. */
export interface Leaving {
  name: string;
  invited: boolean;
}

const leaves = ({ name, invited }: Leaving) => `${name}’s ${invited ? "invitation" : "account"}`;

/** The one sentence over several: what they are where they are all the same. */
function several(those: readonly Leaving[], same: (what: string) => string, mixed: string): string {
  const invitations = those.filter((one) => one.invited).length;
  if (invitations !== 0 && invitations !== those.length) return `${those.length} ${mixed}`;
  return `${those.length} ${same(invitations === 0 ? "accounts" : "invitations")}`;
}

/** The line above the list while deletions run; none while none does. */
export function runningLine(running: readonly Leaving[]): string | null {
  if (running.length === 0) return null;
  const says = running.length === 1 ? `${leaves(running[0])} is being deleted`
    : several(running, (what) => `${what} are being deleted`, "deletions are running");
  return `${says}. You can leave this page.`;
}

/** The line that says which deletions are over. */
export function doneLine(done: readonly Leaving[]): string | null {
  if (done.length === 0) return null;
  return done.length === 1 ? `${leaves(done[0])} is deleted.` : `${several(done, (what) => `${what} are deleted`, "deletions are done")}.`;
}

/** The note over a deletion that nobody carries on any more. */
export const stuckNote = (one: Leaving): string =>
  `${leaves(one)} could not be deleted completely. It stays closed: nobody can sign in to it or open its work.`;

/** The note over a deletion that never began: the person is still there. */
export const neverBeganNote = (one: Leaving): string => `${leaves(one)} was not deleted. Try again.`;

/** A row's own words. `waiting` counts the work that still uses the person's
 * data and that the deletion lets finish. */
export function rowWords(state: "pending" | "needs-retry", waiting: number): string {
  if (state === "needs-retry") return "Deletion unfinished";
  return waiting > 0 ? `Deleting · waiting for ${waiting} running ${waiting === 1 ? "job" : "jobs"}` : "Deleting";
}
