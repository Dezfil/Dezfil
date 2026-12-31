import type { TableFeaturesResult } from "@/lib/table-service";
import { counted } from "@/lib/counted";

/**
 * The count sentence of a features readout, in the words the read
 * warrants: a sampled read draws the first cap-many features while its
 * total counts the table's rows, geometry or none, so the sentence says
 * features drawn, of rows. The results band, the Data Explorer's
 * preview and the SQL workspace's table preview share it, so the three
 * cannot drift apart again.
 */
export function featureCountReadout(r: Pick<TableFeaturesResult, "featureCount" | "sampled" | "totalCount">): string {
  const drawn = counted(r.featureCount ?? 0, "feature");
  return r.sampled ? `${drawn} drawn, of ${counted(r.totalCount ?? 0, "row")}` : drawn;
}

/** What an import would bring, over the map that draws the first of it. */
export function importPreviewReadout(r: { featureCount: number; truncated: boolean; cap: number }): string {
  return `Showing ${counted(r.featureCount, "feature")} on the map${r.truncated ? `, first ${r.cap.toLocaleString("en-US")} of more` : ""}`;
}
