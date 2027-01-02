import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { AccountScope } from "@/lib/auth/scope";
import { dataDir } from "@/lib/config";
import type { PrivateMapContext } from "@/lib/field-dependencies";
import { privateRenderFields } from "@/lib/layer-render-fields";
import { liveRenderFilters, renderFilters } from "@/lib/layer-render-filters";
import { limits } from "@/lib/limits";
import { stableJson } from "@/lib/metadata/history";
import type { Layer } from "@/lib/metadata/maps";
import { rewriteTableReferences } from "@/lib/operations/sql-references";
import { resolveClassified, type Namespace, type ReachableDataset } from "@/lib/query/bindings";
import { layerEvaluation } from "@/lib/query/context";
import { namespaceFor } from "@/lib/query/namespace";
import { queryRetentionGeneration, registerQueryStore } from "@/lib/query/retained";
import { isAggregated, isOdViz, type LayerViz } from "@/lib/viz";
import { templateFileDigest } from "./files";

/**
 * The shipped templates' layers, drawn once when the image was built.
 *
 * A template's data never changes, so everybody who opens it waited for the
 * same drawing to be made again, and so did everybody who copied it. The
 * image holds those drawings in the compact form (drawing-wire), and a layer
 * that would be drawn the same way is answered with one of them.
 *
 * Which layer that is, is read from what the layer draws and never from
 * where it came from: nothing marks a copy, and nothing has to be told that
 * it was changed. A drawing is a layer's when
 *  - its query is the one that was drawn, with each table it reads holding
 *    byte for byte what the template's table holds, whatever its name is
 *    here. A table counts only where the reader reaches it, as it does for
 *    the engine;
 *  - its type, the filters applied in the query, the filters left to the
 *    canvas and the properties carried are the ones that were drawn;
 *  - this build of the server, in the same time zone, would draw it, and the
 *    limits it draws within leave room for it.
 * Any other layer is drawn as ever.
 */

/** One drawing in the folder's index. */
export interface ReadyEntry {
  /** What its query reads, by `queryKey`. */
  query: string;
  /** The columns the query gives beside its geometries, in order. */
  columns: string[];
  /** How it was drawn, by `shapeOf`. */
  shape: string;
  /** The features in it, those they stand for, and the bytes of its JSON,
   * which the limits are held to. */
  features: number;
  held: number;
  bytes: number;
  /** Whether it says that the layer is too large for the types that draw
   * every feature, which the features its cells stand for decide. */
  tooLarge: boolean;
  /** The file, which is named by its content. */
  file: string;
}

export interface ReadyIndex {
  format: number;
  /** The build of the server that drew them, and its time zone. */
  build: string;
  zone: string;
  /** The tables they were drawn from: each one's checksum and size. */
  tables: Record<string, number>;
  drawings: ReadyEntry[];
}

export const READY_INDEX_FILE = "index.json";
export const READY_INDEX_FORMAT = 1;
/** The file of a drawing, under Brotli. */
export const readyFile = (sha256: string) => `${sha256}.drawing`;
export const readyDrawingsDir = () => path.join(/* turbopackIgnore: true */ process.cwd(), "template-drawings");
export const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
/** This build of the server; null where it was not built, as in development. */
export function serverBuild(): string | null {
  try { return readFileSync(path.join(/* turbopackIgnore: true */ process.cwd(), ".next", "BUILD_ID"), "utf8").trim() || null; }
  catch { return null; }
}

/** The index, when this server may use what it lists. A server that is being
 * developed draws with the code it has now, whatever was built before. */
function readIndex(): ReadyIndex | null {
  if (process.env.NODE_ENV !== "production") return null;
  try {
    const index = JSON.parse(readFileSync(path.join(readyDrawingsDir(), READY_INDEX_FILE), "utf8")) as ReadyIndex;
    return index.format === READY_INDEX_FORMAT && index.build === serverBuild() && index.zone === timeZone() ? index : null;
  } catch { return null; }
}
/** Read once: the folder is part of the image. */
const shipped: { index?: ReadyIndex | null } = {};
const readyIndex = () => (shipped.index === undefined ? (shipped.index = readIndex()) : shipped.index);
export function forgetReadyDrawings(): void { delete shipped.index; digests.clear(); }

/** A table's checksum, by its file, size and time. Only files as large as
 * one of the drawn tables are read for it. */
const REMEMBERED = 256;
const digests = new Map<string, string>();
export const digestsForTests = () => [...digests.keys()];
registerQueryStore({ drain: async () => {}, busy: () => false, clear: () => digests.clear() });

/** The checksum of a table's file, or null where it has another size than
 * all of these. */
export async function checksumOf(table: string, sizes: readonly number[]): Promise<string | null> {
  const file = path.join(dataDir(), table), found = statSync(file, { throwIfNoEntry: false });
  if (!found || !sizes.includes(found.size)) return null;
  const key = JSON.stringify([table, found.size, found.mtimeMs]), known = digests.get(key);
  if (known !== undefined) return known;
  const generation = queryRetentionGeneration(), digest = await templateFileDigest(file).catch(() => null);
  if (digest === null) return null; // It went while it was read.
  if (generation === queryRetentionGeneration()) digests.set(key, digest);
  if (digests.size > REMEMBERED) digests.delete(digests.keys().next().value!);
  return digest;
}

const TEMPLATE_ARTIFACT = /(?:^|[\\/])template-([0-9a-f]{64})\.parquet$/;

/** The checksum of a dataset's file where it is one of these tables. */
async function contentOf(dataset: ReachableDataset, tables: Readonly<Record<string, number>>): Promise<string | null> {
  const named = dataset.ownerId === null ? TEMPLATE_ARTIFACT.exec(dataset.file)?.[1] : undefined;
  if (named) return Object.hasOwn(tables, named) ? named : null;
  // Somebody's own drawing says in its answer which state of it was drawn.
  if (dataset.source === "sketch") return null;
  const digest = await checksumOf(dataset.file, Object.values(tables));
  return digest !== null && Object.hasOwn(tables, digest) ? digest : null;
}

/**
 * What a query reads, as a key: its text with every table under a name of
 * its place in it, and what each of those tables holds. Null where it reads
 * something else than these tables.
 */
export async function queryKey(sql: string, namespace: Namespace, tables: Readonly<Record<string, number>>): Promise<string | null> {
  const names = new Map<string, number>();
  const text = rewriteTableReferences(sql, (name) => {
    if (!names.has(name)) names.set(name, names.size + 1);
    return `table_${names.get(name)}`;
  }, { keepBoundName: true });
  const read: unknown[] = [];
  for (const name of names.keys()) {
    const resolution = resolveClassified(namespace, { form: "plain", name });
    const content = resolution.status === "bound" ? await contentOf(resolution.dataset, tables) : null;
    if (content === null || resolution.status !== "bound") return null;
    read.push([content, resolution.dataset.geometryColumn]);
  }
  return createHash("sha256").update(JSON.stringify([text, read])).digest("base64url");
}

/** What of a layer's type decides its features. Its colors, the height of its
 * cells or arcs and the radius of its clusters are the canvas's. */
function drawnAs(viz: LayerViz): unknown[] {
  if (isAggregated(viz)) return [viz.type, viz.cellKm, viz.aggregate, viz.elevation?.aggregate ?? null];
  return isOdViz(viz) ? [viz.type, viz.origin, viz.dest] : [viz.type];
}

/** How a layer is drawn from its query's rows: as what, with which filters
 * applied, which left to the canvas, and carrying which properties. The
 * bounds of those left to the canvas are the canvas's alone, but whether
 * there are any decides whether the column has to be one it can read. */
export function shapeOf(layer: Layer, context: PrivateMapContext, columns: string[]): string {
  const live = liveRenderFilters(layer, context.timeline).map(({ field, kind, min, max }) => [field, kind, min !== null || max !== null]);
  const shape = [drawnAs(layer.viz), renderFilters(layer, context.timeline), live, isAggregated(layer.viz) ? null : privateRenderFields(layer, columns, context)];
  return createHash("sha256").update(stableJson(shape)).digest("base64url");
}

export interface ReadyDrawing {
  /** The entity tag of every answer this drawing is, packed or not. */
  tag: string;
  /** Where it lies, under Brotli. */
  file: string;
}

/** The drawing that is this layer's answer for this reader, or null where it
 * has to be drawn. */
export async function readyDrawing(scope: AccountScope, layer: Layer, context: PrivateMapContext): Promise<ReadyDrawing | null> {
  const index = readyIndex();
  if (!index) return null;
  const query = await queryKey(layer.sql, namespaceFor(layerEvaluation(scope, layer)), index.tables);
  const candidates = query === null ? [] : index.drawings.filter((entry) => entry.query === query);
  const { renderCapFeatures: features, renderCapBytes: bytes } = limits;
  const entry = candidates.find((entry) => entry.shape === shapeOf(layer, context, entry.columns));
  if (!entry || entry.features > features || entry.bytes > bytes || entry.held > features !== entry.tooLarge) return null;
  return { tag: `W/"${entry.file}"`, file: path.join(readyDrawingsDir(), readyFile(entry.file)) };
}
