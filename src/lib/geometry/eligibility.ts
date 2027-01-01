import type { DatasetScope } from "@/lib/query/access";
import { authorityOf } from "@/lib/query/context";
import { isPublicationScope } from "@/lib/publish/publication-scope";
import type { ReachableDataset } from "@/lib/query/bindings";
import { choosesGeometry } from "./sources";

/** Whether this person can choose the geometry of this table on its page: it
 * came from a file or a link, and it is theirs. Asked before anything tells
 * them to do so. */
export function mayChooseGeometry(scope: DatasetScope, table: Pick<ReachableDataset, "source" | "ownerId">): boolean {
  const authority = authorityOf(scope);
  return choosesGeometry(table.source) && !isPublicationScope(authority) && table.ownerId !== null && table.ownerId === authority.accountId;
}
