import type { Account } from "@/lib/metadata/accounts";

/** What an admin changes about a person in one press. */
export type AccessChange = { isAdmin?: boolean; status?: "active" | "deactivated" };
type Person = Pick<Account, "name" | "lastSignInAt">;
type Standing = Pick<Account, "status" | "isAdmin" | "lastSignInAt">;

/** An account whose person never signed in, whatever its status is. */
export const isInvitation = (person: Pick<Account, "lastSignInAt">): boolean => person.lastSignInAt === null;

/** What an admin did to a person, in one sentence. */
export function changeWords(person: Person, change: AccessChange): string {
  const { name } = person, invitation = isInvitation(person);
  if (change.status === "deactivated") return invitation ? `${name} is deactivated.` : `${name} is deactivated. Their work stays, read-only.`;
  if (change.status === "active") return invitation ? `${name}’s invitation is open again. They have not signed in yet.` : `${name} is active again.`;
  return change.isAdmin ? `${name} is now an admin.` : `${name} is no longer an admin.`;
}

/** Whether a person still stands as a change left them, so that its sentence
 * and its Undo hold. Somebody else may have changed them since, or an answer
 * of the admin's own that got lost. */
export function stillSo(now: Standing, then: Standing, change: AccessChange): boolean {
  if (change.status === undefined) return now.isAdmin === change.isAdmin;
  return (now.status === "deactivated") === (change.status === "deactivated") && isInvitation(now) === isInvitation(then);
}

/** What Undo does about a change; null where the row's own buttons are the
 * way back. */
export function undoOf(change: AccessChange): AccessChange | null {
  if (change.status === "deactivated") return { status: "active" };
  return change.isAdmin === undefined ? null : { isAdmin: !change.isAdmin };
}

/** What a new sign-in link ends, asked before it is made. Somebody who never
 * signed in has no password, session or key to lose. */
export const newLinkWords = (person: Pick<Account, "lastSignInAt">): string => isInvitation(person)
  ? "The link you gave them before stops working."
  : "The current password, earlier links and browser sessions stop working, and any AI key of theirs is removed. When the link is used, API tokens and assistant work end too.";

/** What a button that ends something asks first: the question names the
 * person, the words under it say what follows. */
export function questionOf(person: Pick<Account, "name" | "status" | "lastSignInAt">, act: "reset" | "deactivate"): { title: string; words: string } {
  const { name, status } = person;
  if (act === "deactivate") return { title: `Deactivate ${name}?`, words: "Browser sessions will end and API tokens will lose access. Their work stays here." };
  return {
    title: status === "invited" ? `Make a new sign-in link for ${name}?` : `Reset the password of ${name}?`,
    words: newLinkWords(person),
  };
}

/** With a sign-in service there is no link to give. */
export const invitedWords = ({ name }: Pick<Person, "name">, link: boolean): string =>
  `${name} is invited.${link ? " Give them the sign-in link." : ""}`;

export const pictureWords = ({ name }: Pick<Person, "name">): string => `${name}’s picture is removed.`;
