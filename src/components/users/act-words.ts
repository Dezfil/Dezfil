import type { Account } from "@/lib/metadata/accounts";

/** An account whose person never signed in, whatever its status is. */
export const isInvitation = (person: Pick<Account, "lastSignInAt">): boolean => person.lastSignInAt === null;
