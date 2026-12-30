import { requireReachable } from "@/lib/auth/reach";
import { requireAccountScope, type AccountScope } from "@/lib/auth/scope";
import { listReachableTables, reachedTableProjectIds } from "@/lib/metadata/owned-tables";
import type { Bbox } from "./bbox";
import { startBox } from "./import-area";
import { tableBoxes } from "./table-extents";

/**
 * Where an area to import starts: a project's datasets when one is named, the
 * account's own otherwise. It answers one box or none, never whose data it is
 * or which: a reader of the project may read each of those datasets whole.
 */
export async function importStart(scope: AccountScope, project: string | null): Promise<{ area: Bbox | null }> {
  const me = requireAccountScope(scope);
  if (project !== null) requireReachable(scope, "project", project);
  const filed = project === null ? null : reachedTableProjectIds(scope);
  const tables = listReachableTables(scope).filter(({ table, ownerId }) =>
    filed ? filed.get(table.id)?.includes(project!) : ownerId === me).map(({ table }) => table);
  const boxes = await tableBoxes(tables);
  return {
    area: startBox(tables.flatMap((table) => {
      const box = boxes.get(table.id);
      return box ? [{ box, changed: table.importedAt ?? table.createdAt }] : [];
    })),
  };
}
