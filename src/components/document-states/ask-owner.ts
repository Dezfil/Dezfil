import { firstName, type PersonLabel } from "../sharing/people";
import type { DocumentNoun } from "./saver";

/** "Ask Lena, who owns this map.", for what only somebody else can open. Null
 * where there is nobody to ask: on the reader's own, while the owner's account
 * is deactivated, and where no person owns it (a template). */
export function askOwner({ noun, owner, reader, ownerDeactivated = false }: {
  noun: DocumentNoun; owner: PersonLabel | null | undefined; reader: string | null; ownerDeactivated?: boolean;
}): string | null {
  if (!owner || ownerDeactivated || reader === null || owner.sqlName === reader) return null;
  return `Ask ${firstName(owner.name)}, who owns this ${noun}.`;
}
