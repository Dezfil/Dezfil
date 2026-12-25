import { datasetPageHref } from "../dataset-doors";
import type { SettleReport } from "../upload-queue";

/** Where the notice of a settled upload leads on to. */
export type NextStep = { kind: "map"; dataset: string } | { kind: "page"; href: string };

/**
 * What to do next with what was just uploaded. One file that became one
 * dataset goes on a map, or to its own page where it has nothing to draw
 * yet. After several there is no one thing to do next. The dataset is the
 * uploader's own, so its plain name is the name they type for it.
 */
export function nextStep(report: Pick<SettleReport, "files" | "tables">): NextStep | null {
  if (report.files !== 1 || report.tables.length !== 1) return null;
  const [{ name, geometryColumn }] = report.tables;
  return geometryColumn ? { kind: "map", dataset: name } : { kind: "page", href: datasetPageHref({ qualifiedName: name }) };
}
