import { formatBytes, type MapOverview, type TableListing } from "../api";
import { ownedByOther } from "../sharing/people";
import type { WorkflowListing } from "../workflow-model";
import {
  DATASET_FORMAT_LABEL,
  DEFAULT_DATASET_FORMAT,
  type DatasetFormat,
} from "@/lib/export/dataset-format";
import { archiveBaseName, archiveFiles } from "@/lib/export/project-archive";

/**
 * The 16-C export dialog's pure model: the project's members as the
 * listings answer them, the picker rows' facts and sub-line precedence, the group smalls, the exact footer and download
 * forms, the partial-size qualification, the omitted line, and the
 * review tree with its display-only truncation. The dialog only
 * presents.
 */

export interface ExportMapRow {
  id: string;
  name: string;
  layerCount: number;
  published: boolean;
}

export interface ExportWorkflowRow {
  id: string;
  name: string;
  nodeCount: number;
}

export interface ExportDatasetRow {
  id: string;
  name: string;
  /** The name its reader types, which its file in the archive carries. */
  qualifiedName: string;
  /** Its owner's name when it is somebody else's. */
  owner: string | null;
  sizeBytes: number | null;
  source: string;
  /** What calculated it, where the reader can open that; null otherwise. */
  madeBy: "workflow" | "tool" | null;
  projectIds: string[];
  /** The dataset's spatial identity, for the tile. */
  geometryColumn: string | null;
  geometryType: string | null;
}

/** What made each calculated dataset, by the results the readable workflows
 * and the builder's tools name as theirs: every runner's, since each run of a
 * shared workflow leaves its runner a dataset of their own. */
function makers(recipes: readonly WorkflowListing[]): Map<string, "workflow" | "tool"> {
  const made = new Map<string, "workflow" | "tool">();
  for (const recipe of recipes) {
    const maker = recipe.origin === "workflow" ? "workflow" : "tool";
    for (const step of recipe.steps) {
      for (const output of [step.output, ...(step.otherOutputs ?? [])]) {
        if (output && made.get(output.id) !== "workflow") made.set(output.id, maker);
      }
    }
  }
  return made;
}

/** The project's members as the dialog offers them, each kind in its
 * listing's order, which is the order the archive names its files in. */
export function exportRows(input: {
  projectId: string;
  /** The listings of the project's maps and datasets. */
  maps: readonly MapOverview[];
  tables: readonly TableListing[];
  /** Everything the reader can open that calculates datasets, wherever it is
   * filed: the project's workflows are among them. */
  recipes: readonly WorkflowListing[];
  me: string | null;
}): { maps: ExportMapRow[]; workflows: ExportWorkflowRow[]; datasets: ExportDatasetRow[] } {
  const made = makers(input.recipes);
  return {
    maps: input.maps.map((m) => ({
      id: m.id,
      name: m.name,
      layerCount: m.layerCount,
      published: m.publishedAt !== null,
    })),
    workflows: input.recipes
      .filter((w) => w.origin === "workflow" && w.projectId === input.projectId)
      .map((w) => ({ id: w.id, name: w.name, nodeCount: w.steps.length })),
    datasets: input.tables.map((t) => ({
      id: t.id,
      name: t.name,
      qualifiedName: t.qualifiedName,
      owner: ownedByOther(t.owner, input.me) ? t.owner.name : null,
      sizeBytes: t.sizeBytes,
      source: t.source,
      madeBy: made.get(t.id) ?? null,
      projectIds: t.projectIds,
      geometryColumn: t.geometryColumn,
      geometryType: t.geometryType,
    })),
  };
}

/** The dialog's first line, under the picked format. GeoJSON cannot hold a
 * table without geometry, which goes as CSV. */
export function exportLine(format: DatasetFormat): string {
  const as = format === "geojson" ? `${DATASET_FORMAT_LABEL.geojson} or ${DATASET_FORMAT_LABEL.csv}` : DATASET_FORMAT_LABEL[format];
  return `One .zip file. The datasets, as ${as}, can be uploaded to any Dezfil. Maps and workflows are JSON, to keep.`;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function mapRowMeta(row: ExportMapRow): string {
  return `${plural(row.layerCount, "layer")}${row.published ? " · published" : ""}`;
}

export function workflowRowMeta(row: ExportWorkflowRow): string {
  return plural(row.nodeCount, "node");
}

const MADE = {
  workflow: "Made by a workflow",
  tool: "Made with a tool",
  unknown: "A calculated result",
} as const;

/** The dataset sub-line: whose it is when it is somebody else's, in front of
 * the rest. The shared-copy line wins over the result line when both apply;
 * other memberships in the stable order (alphabetical). */
export function datasetSub(
  row: ExportDatasetRow,
  scopeProjectId: string,
  names: ReadonlyMap<string, string>,
): { owner: string | null; text: string } {
  const text = ownSub(row, scopeProjectId, names);
  if (row.owner === null) return { owner: null, text };
  return { owner: row.owner, text: text ? `’s · ${text}` : "’s dataset" };
}

function ownSub(
  row: ExportDatasetRow,
  scopeProjectId: string,
  names: ReadonlyMap<string, string>,
): string {
  const others = row.projectIds
    .filter((id) => id !== scopeProjectId)
    .map((id) => names.get(id))
    .filter((n): n is string => typeof n === "string")
    .sort((a, b) => a.localeCompare(b));
  if (others.length > 0) {
    return `also in ${others.join(", ")}, included as a copy`;
  }
  return row.source === "operation" ? MADE[row.madeBy ?? "unknown"] : "";
}

/** The selected datasets' artifact-size total under the rule: sum
 * the known sizes; any unknown marks the total partial. */
export function sizeTotal(rows: ExportDatasetRow[]): {
  bytes: number;
  partial: boolean;
} {
  let bytes = 0;
  let partial = false;
  for (const r of rows) {
    if (r.sizeBytes === null) partial = true;
    else bytes += r.sizeBytes;
  }
  return { bytes, partial };
}

/** The shipped partial form: "≥ 2 KB" (the sizeLabel precedent). */
export function sizeText(total: { bytes: number; partial: boolean }): string {
  return `${total.partial ? "≥ " : ""}${formatBytes(total.bytes)}`;
}

/** The group heading's small: the count alone when everything is
 * selected, "n of m" otherwise; datasets append the size. */
export function groupSmall(picked: number, all: number, size?: string): string {
  const counts = picked === all ? String(picked) : `${picked} of ${all}`;
  return size === undefined ? counts : `${counts} · ${size}`;
}

export interface SelectionCounts {
  maps: number;
  workflows: number;
  datasets: number;
}

/** The footer's exact form, zero counts included — or "Nothing
 * chosen". A null size (a converting format) claims no total. */
export function footerStatus(
  counts: SelectionCounts,
  size: string | null,
): string {
  const total = counts.maps + counts.workflows + counts.datasets;
  if (total === 0) return "Nothing chosen";
  const counted = `${plural(counts.maps, "map")} · ${plural(counts.workflows, "workflow")} · ${plural(counts.datasets, "dataset")}`;
  return size === null ? counted : `${counted} · ${size}`;
}

/** "Left out:" content — each non-zero omitted group, dot-joined;
 * empty when nothing is omitted. */
export function omittedLine(left: SelectionCounts): string {
  const parts: string[] = [];
  if (left.maps) parts.push(plural(left.maps, "map"));
  if (left.workflows) parts.push(plural(left.workflows, "workflow"));
  if (left.datasets) parts.push(plural(left.datasets, "dataset"));
  return parts.join(" · ");
}

export interface TreeRow {
  depth: 0 | 1 | 2;
  label: string;
  note?: string;
  kind: "dir" | "file";
}

/** The review tree (complete):
 * the root by the effective name, the manifest's note, a folder per
 * non-empty chosen group, and EVERY chosen file named — the frame
 * scrolls, the list never summarizes. The file names are the archive's
 * own: the server names its members by the same rule. */
export function treeRows(opts: {
  file: string;
  maps: ExportMapRow[];
  workflows: ExportWorkflowRow[];
  datasets: ExportDatasetRow[];
  /** The datasets folder's note; null when no size can be claimed. */
  datasetSize: string | null;
  datasetFormat?: DatasetFormat;
}): TreeRow[] {
  const base = archiveBaseName(opts.file);
  const rows: TreeRow[] = [
    { depth: 0, label: `${base}.dezfil/`, kind: "dir" },
    {
      depth: 1,
      label: "project.json",
      note: "name, note, what is inside",
      kind: "file",
    },
  ];
  const files = archiveFiles(opts, opts.datasetFormat ?? DEFAULT_DATASET_FORMAT);
  const folder = (label: string, note: string, paths: string[]) => {
    rows.push({ depth: 1, label, note, kind: "dir" });
    for (const path of paths) rows.push({ depth: 2, label: path.slice(label.length), kind: "file" });
  };
  if (opts.maps.length) {
    folder(
      "maps/",
      plural(opts.maps.length, "map"),
      files.maps,
    );
  }
  if (opts.workflows.length) {
    folder(
      "workflows/",
      plural(opts.workflows.length, "workflow"),
      files.workflows,
    );
  }
  if (opts.datasets.length) {
    folder(
      "datasets/",
      opts.datasetSize === null
        ? plural(opts.datasets.length, "dataset")
        : `${plural(opts.datasets.length, "dataset")} · ${opts.datasetSize}`,
      files.datasets,
    );
  }
  return rows;
}
