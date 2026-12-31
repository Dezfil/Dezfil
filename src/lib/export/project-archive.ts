import { datasetFileName, type DatasetFormat } from "./dataset-format";
import { cutToBytes, NAME_LETTERS } from "./download-name";

/**
 * The 16-C archive's pure pieces: the naming rule — shared verbatim
 * by the dialog and the server so the field, the tree, the download
 * name, the archive root and every file in it cannot disagree — and the
 * projections, which turn the documented wire shapes into the bundle's
 * portable documents. With no importer shipped, the format binds no
 * consumer yet. This module needs nothing of the server, so client code
 * can import it.
 */

/** The reference's file form: lowercase, runs of anything but letters and
 * digits to one hyphen, trimmed — and the ruled `project` fallback when
 * nothing survives. The letters of every script stay: the archive names its
 * files in UTF-8. */
export function archiveBaseName(name: string): string {
  return slug(name) || "project";
}

const BETWEEN_WORDS = new RegExp(`[^${NAME_LETTERS}]+`, "gu");

function slug(name: string): string {
  return cutToBytes(name.normalize("NFC").toLowerCase().replace(BETWEEN_WORDS, "-").replace(/^-/, "")).replace(/-$/, "");
}

/** Member file base names, per folder: the slug of each member's name
 * in the server's listing order, collisions suffixed ordinally in that
 * same order (never the caller's array order — the preflight restores
 * the canonical order first). An empty file form falls to `untitled`
 * and collides like any other name. */
export function memberFileNames(names: string[]): string[] {
  // Every EMITTED name is tracked, not just each base's count: with
  // names slugging to "map", "map" and "map-2", counting bases alone
  // would emit "map-2" twice — the suffix advances
  // until the candidate is genuinely unused.
  const used = new Set<string>();
  return names.map((name) => {
    const base = slug(name) || "untitled";
    let candidate = base;
    for (let n = 2; used.has(candidate); n++) candidate = `${base}-${n}`;
    used.add(candidate);
    return candidate;
  });
}

/** What an archive names its files by: a map or a workflow by its name, a
 * dataset by the name its exporter types for it. */
export interface ArchiveMembers {
  maps: readonly { name: string }[];
  workflows: readonly { name: string }[];
  datasets: readonly { qualifiedName: string; geometryColumn: string | null }[];
}

/** Every file an archive holds beside its manifest, as its path under the
 * archive's root and in the members' order, which is the server's listing
 * order. The one rule: the server writes these and the dialog lists them. */
export function archiveFiles(
  members: ArchiveMembers,
  format: DatasetFormat,
): { maps: string[]; workflows: string[]; datasets: string[] } {
  const documents = (folder: string, of: readonly { name: string }[]) =>
    memberFileNames(of.map((member) => member.name)).map((name) => `${folder}/${name}.json`);
  return {
    maps: documents("maps", members.maps),
    workflows: documents("workflows", members.workflows),
    datasets: members.datasets.map(
      (d) => `datasets/${datasetFileName(d.qualifiedName, format, d.geometryColumn !== null)}`,
    ),
  };
}

/** The map document: the documented map-with-layers facts, its owner
 * and SQL home included, minus publication STATE — the fact, the
 * credential, the timestamp
 * ("Publishing belongs to this server", the ruled callout) — and minus
 * project membership (the archive's own structure carries it). The
 * authored publication CONTROLS (publishedFields, widgetsPublished)
 * are the author's definition and stay. */
export function mapProjection(wire: Record<string, unknown>): object {
  const kept = { ...wire };
  delete kept.publishToken;
  delete kept.publishedAt;
  delete kept.published;
  delete kept.projectId;
  return kept;
}

interface WorkflowStepWire {
  id: unknown;
  ordinal: unknown;
  operation: unknown;
  parameters: unknown;
  origin: unknown;
}

/** The workflow document: an explicit allow-list of definition
 * facts — identity, name, origin, its SQL home, timestamps, and each node's own
 * definition — with the documented layout payload as its annex, and
 * none of the wire's interleaved runtime (status, outputs, conditions,
 * causes, missing inputs, lineage, attempts, success times) or its
 * membership. */
export function workflowProjection(
  wire: {
    id: unknown;
    name: unknown;
    origin: unknown;
    home?: unknown;
    createdAt: unknown;
    updatedAt: unknown;
    steps: Record<string, unknown>[];
  },
  layout: unknown,
): object {
  return {
    id: wire.id,
    name: wire.name,
    origin: wire.origin,
    // The SQL home its steps' plain names mean.
    home: wire.home,
    createdAt: wire.createdAt,
    updatedAt: wire.updatedAt,
    steps: wire.steps.map(
      (s): WorkflowStepWire => ({
        id: s.id,
        ordinal: s.ordinal,
        operation: s.operation,
        parameters: s.parameters,
        origin: s.origin,
      }),
    ),
    layout,
  };
}
