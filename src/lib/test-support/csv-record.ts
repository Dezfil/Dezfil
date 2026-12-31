import { metadataDb } from "@/lib/metadata/db";
import type { DataTable } from "@/lib/metadata/tables";

/** Leaves a dataset from a link without what an import remembers of the
 * reading of its CSV, as every dataset is that was imported before that. */
export function forgetCsvRecord(table: DataTable): void {
  metadataDb().prepare("UPDATE data_tables SET source_params = ? WHERE id = ?").run(JSON.stringify({ url: table.sourceParams!.url }), table.id);
}
