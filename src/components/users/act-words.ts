import type { Account } from "@/lib/metadata/accounts";

/** What an admin changes about a person in one press. */
export type AccessChange = { isAdmin?: boolean; status?: "active" | "deactivated" };
type Person = Pick<Account, "name" | "lastSignInAt">;

/** An account whose person never signed in, whatever its status is. */
export const isInvitation = (person: Pick<Account, "lastSignInAt">): boolean => person.lastSignInAt === null;

/** What an admin did to a person, in one sentence. */
export function changeWords(person: Person, change: AccessChange): string {
  const { name } = person, invitation = isInvitation(person);
  if (change.status === "deactivated") return invitation ? `${name} is deactivated.` : `${name} is deactivated. Their work stays, read-only.`;
  if (change.status === "active") return invitation ? `${name}’s invitation is open again. They have not signed in yet.` : `${name} is active again.`;
  return change.isAdmin ? `${name} is now an admin.` : `${name} is no longer an admin.`;
}

/** What Undo does about a change; null where the row's own buttons are the
 * way back. */
export function undoOf(change: AccessChange): AccessChange | null {
  if (change.status === "deactivated") return { status: "active" };
  return change.isAdmin === undefined ? null : { isAdmin: !change.isAdmin };
}

/** With a sign-in service there is no link to give. */
export const invitedWords = ({ name }: Pick<Person, "name">, link: boolean): string =>
  `${name} is invited.${link ? " Give them the link below." : ""}`;

export const pictureWords = ({ name }: Pick<Person, "name">): string => `${name}’s picture is removed.`;
