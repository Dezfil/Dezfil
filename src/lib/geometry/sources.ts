import type { TableSource } from "@/lib/metadata/tables";

/** The sources whose tables take a choice of geometry: a file and a link. A
 * query's result has the geometry its query gives it, and every other source
 * brings its own. */
export const choosesGeometry = (source: TableSource): boolean => source === "upload" || source === "url";
