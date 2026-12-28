import { rethrowStorageFailure } from "@/lib/system/storage-errors";
import { withTrustedMutation } from "@/lib/trusted-mutation";
import { currentTrustedOperation, isTrustedOperationRefusal, type TrustedOperationOptions } from "@/lib/trusted-operation";
import { captureIngestBudget, type IngestBudget } from "./budget";
import type { ReceivedUpload } from "./receive";
import { registerAccountFile, removeAccountFile } from "@/lib/ingest/file-ownership";
import { ownedTableNames, listOwnedTables } from "@/lib/metadata/owned-tables";
import { requireFilingDestination } from "@/lib/auth/reach";
import { requireAccountScope, type AccountScope } from "@/lib/auth/scope";
import { admitAccountWork } from "@/lib/auth/account-deletion-admission";
import { declaredSystem, replayGeometryRelation, type GeometryReplay } from "@/lib/geometry/replay";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { mkdir } from "node:fs/promises";
import { dataDir } from "@/lib/config";
import { withConnection } from "@/lib/duckdb";
import { ApiError } from "@/lib/api/errors";
import { metadataDb } from "@/lib/metadata/db";
import { fileOwnedTable } from "@/lib/metadata/owned-tables";
import {
  insertTable,
  type DataTable,
  type TableFormat,
} from "@/lib/metadata/tables";
import { deriveTableName } from "./naming";
import {
  detectFormat,
  importFile,
  lit,
  measureArtifact,
  requireLinkImportRule,
  type IngestProvenance,
} from "./ingest";
import { extractArchive } from "./container";
import { unreadable, UNREADABLE } from "./engine-words";
import { crsFromType, fileLayers, fileRelation, prepareKml } from "./file-reader";
import { inWgs84, isTurned, requireTurned, withoutShift } from "./file-source";
import { ingestScratchDir } from "./scratch";
import type { KmlCount } from "./kml-count";
import { lackingOfKml, unseenIn } from "./left-out";
import { fillUp, keepLetters } from "./shapefile-rows";
import { missingOf, type CountedLayer } from "./whole-layer";

/**
 * The spatial ingest road: Shapefile zips, GeoPackage, and KML/KMZ, read
 * through DuckDB spatial's GDAL reader. Unlike the one-file one-table
 * formats, these can hold several layers — each spatial layer lands as its
 * own table, the group shares provenance, and the whole import is atomic:
 * any layer failing removes everything the import built.
 */

export type GdalFormat = "shapefile" | "geopackage" | "kml";

export function isGdalFormat(format: TableFormat): format is GdalFormat {
  return format === "shapefile" || format === "geopackage" || format === "kml";
}

function malformed(format: GdalFormat, detail: string): ApiError {
  return new ApiError(
    "malformed_file",
    `The file could not be read as ${format}: ${detail}`,
    422,
  );
}

/** A member of the import answer that did not become a table, or lacks a part
 * of what the others hold. */
export interface SkippedLayer {
  layer: string;
  reason: string;
  /** Its table was made, and lacks what the reason says. */
  imported?: true;
}

/** What a table that was made lacks, as one entry, or none. */
const lacking = (layer: string, missing: string[] = []): SkippedLayer[] => missing.length ? [{ layer, reason: missing.join("; "), imported: true }] : [];

/** What an import created — one table for the single-file formats, one
 * per spatial layer for the container formats. */
export interface IngestResult {
  tables: DataTable[];
  skipped: SkippedLayer[];
}

/** Its name is the table-name suffix and the stored refresh recipe. The name
 * passed to the reader is null for single-layer datasets (.shp). */
export interface SpatialLayer extends CountedLayer {
  spatial: boolean;
  /** Rows without a shape that another entry tells of. */
  unshaped?: number;
}

export interface PreparedSource {
  datasets: string[];
  /** Scratch directory to remove when the import settles, if any. */
  scratchDir: string | null;
  /** The files in it that end before the others do. */
  short?: SkippedLayer[];
  /** By dataset, the rows that such an end left without a shape. */
  unshaped?: Map<string, number>;
  /** What a KML says it holds. */
  kml?: KmlCount;
}

/** A file's name in the archive it came in. */
const archiveName = (scratchDir: string, file: string) => path.relative(scratchDir, file).replace(/\\/g, "/");

/** Expand a container into the ingest scratch area when the format needs
 * it, and write a KML out for its reader there; a GeoPackage passes through. */
export async function prepareSource(
  format: GdalFormat,
  sourcePath: string,
  filename: string,
  accountId?: string,
  budget: IngestBudget = captureIngestBudget(),
): Promise<PreparedSource> {
  if (format === "geopackage") return { datasets: [sourcePath], scratchDir: null };

  const scratchDir = path.join(ingestScratchDir(), randomUUID());
  if (accountId) registerAccountFile(accountId, scratchDir, true);
  await mkdir(scratchDir, { recursive: true });
  currentTrustedOperation()?.defer(() => removeAccountFile(scratchDir, { recursive: true, force: true }));
  try {
    const document = path.join(scratchDir, `${randomUUID()}.kml`);
    if (format === "kml" && path.extname(filename).toLowerCase() === ".kml") {
      return { datasets: [document], scratchDir, kml: await prepareKml(sourcePath, document) };
    }
    const { files } = await extractArchive(sourcePath, scratchDir, filename, budget.uploadMaxBytes);

    if (format === "shapefile") {
      const shp = files.filter((f) => f.toLowerCase().endsWith(".shp"));
      if (shp.length === 0) {
        throw malformed(
          "shapefile",
          `the zip contains no shapefile (.shp)${files.length ? `, ${files.length} other member(s)` : ""}`,
        );
      }
      const datasets = shp.map((f) => path.join(scratchDir, f)), short: SkippedLayer[] = [], unshaped = new Map<string, number>();
      // All of them together may grow by as much as an archive may unpack to.
      let room = budget.uploadMaxBytes;
      for (const dataset of datasets) {
        const found = await keepLetters(dataset).then(() => fillUp(dataset, room)).catch((error) => { rethrowStorageFailure(error); throw unreadable("shapefile", error); });
        if (!found) continue;
        room -= found.grown;
        short.push({ layer: archiveName(scratchDir, found.part), reason: found.reason, imported: true });
        unshaped.set(dataset, found.unshaped);
      }
      return { datasets, scratchDir, short, unshaped };
    }

    // .kmz: by convention the document is doc.kml at the root; failing that, the first .kml member.
    const kml =
      files.find((f) => f.toLowerCase() === "doc.kml") ??
      files.find((f) => f.toLowerCase().endsWith(".kml"));
    if (!kml) {
      throw malformed("kml", "the .kmz contains no KML document");
    }
    return { datasets: [document], scratchDir, kml: await prepareKml(path.join(scratchDir, kml), document) };
  } catch (error) {
    // A refusal before the source is handed over cleans its own scratch.
    await removeAccountFile(scratchDir, { recursive: true, force: true });
    throw error;
  }
}

/** Unwrap @duckdb/node-api LIST/STRUCT values into plain arrays/objects. */
function asList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const items = (value as { items?: unknown[] } | null)?.items;
  return Array.isArray(items) ? items : [];
}
function asStruct(value: unknown): Record<string, unknown> {
  const entries = (value as { entries?: Record<string, unknown> } | null)
    ?.entries;
  return entries && typeof entries === "object"
    ? entries
    : ((value ?? {}) as Record<string, unknown>);
}

/**
 * Enumerate a dataset's layers from the reader's metadata. Every layer a
 * later read names MUST come from here: the reader crashes the process on
 * a layer name the dataset does not hold, so enumeration-first is a hard
 * rule, not a nicety.
 */
async function enumerateDataset(
  conn: import("@duckdb/node-api").DuckDBConnection,
  format: GdalFormat,
  datasetPath: string,
  datasetName?: string,
): Promise<SpatialLayer[]> {
  let layers: unknown;
  try {
    layers = await fileLayers(conn, format, datasetPath);
  } catch (error) {
    rethrowStorageFailure(error);
      if (isTrustedOperationRefusal(error)) throw error;
    throw unreadable(format, error);
  }
  if (layers === null) {
    throw malformed(format, UNREADABLE);
  }

  const stem =
    datasetName ?? path.basename(datasetPath, path.extname(datasetPath));
  return asList(layers).map((raw) => {
    const layer = asStruct(raw);
    const geometryFields = asList(layer.geometry_fields);
    const name = String(layer.name ?? stem);
    return {
      // A.shp dataset is one layer named after its archive-relative path (two same-stem shapefiles
      // in different folders must keep distinct identities, or a refresh resolves both to the
      // first). The layer list inside a .shp is not addressable separately.
      name: format === "shapefile" ? stem : name,
      datasetPath,
      readerLayer: format === "shapefile" ? null : name,
      counted: Number(layer.feature_count),
      geometry: geometryFields.length > 0 ? String(asStruct(geometryFields[0]).name || "geom") : null,
      spatial: geometryFields.length > 0,
    };
  });
}

/** Enumerate all spatial+skipped layers of a prepared source, in dataset
 * order. Exported for the refresh road, which must re-validate a stored
 * layer name before reading it. */
export async function enumerateLayers(
  conn: import("@duckdb/node-api").DuckDBConnection,
  format: GdalFormat,
  prepared: PreparedSource,
): Promise<{ spatial: SpatialLayer[]; skipped: SkippedLayer[] }> {
  const spatial: SpatialLayer[] = [];
  const skipped: SkippedLayer[] = [...prepared.short ?? []];
  for (const datasetPath of prepared.datasets) {
    // Shapefile identity is the archive-relative path, extension stripped
    // and slashes normalized — stable across import and refresh.
    const datasetName =
      format === "shapefile" && prepared.scratchDir
        ? archiveName(prepared.scratchDir, datasetPath).replace(/\.[^.]*$/, "")
        : undefined;
    for (const layer of await enumerateDataset(
      conn,
      format,
      datasetPath,
      datasetName,
    )) {
      if (layer.spatial) spatial.push({ ...layer, unshaped: prepared.unshaped?.get(datasetPath) });
      else
        skipped.push({
          layer: layer.name,
          reason: "no geometry: attribute-only content is not imported",
        });
    }
  }
  return { spatial, skipped };
}

/**
 * Build one layer into a GeoParquet artifact and measure it. CRS follows
 * the file's own declaration: a declared non-WGS84 CRS reprojects; an
 * undeclared one (a.prj-less shapefile) is assumed WGS84 and flagged,
 * the same honest flag CSV carries.
 */
export async function buildLayerArtifact(
  conn: import("@duckdb/node-api").DuckDBConnection,
  format: GdalFormat,
  layer: SpatialLayer,
  artifact: string,
  replay?: GeometryReplay,
): Promise<import("./ingest").ArtifactMeta> {
  await mkdir(path.dirname(artifact), { recursive: true });
  const requireWhole = async (read: string) => {
    const missing = await missingOf(conn, format, layer, read);
    if (missing) throw malformed(format, missing);
  };
  if (replay) {
    try {
      const { from } = await fileRelation(conn, format, layer.datasetPath, layer.readerLayer);
      await requireWhole(from);
      // A KML has no place for the name of a system.
      return await replayGeometryRelation(conn, from, artifact, replay, async ({ name, type }) => format === "kml" ? declaredSystem(conn, from, name, { crs: null, named: false }) : crsFromType(type));
    } catch (error) {
      rethrowStorageFailure(error);
      if (error instanceof ApiError || isTrustedOperationRefusal(error)) throw error;
      throw unreadable(format, error);
    }
  }
  let crsAssumed = false;
  let geometryColumn: string | null = null, lost: string[] = [];
  try {
    const { from, columns, number, missing } = await fileRelation(conn, format, layer.datasetPath, layer.readerLayer);
    const geom = columns.find((c) => c.type.startsWith("GEOMETRY"));
    geometryColumn = geom?.name ?? null;

    const crs = geom ? crsFromType(geom.type) : null;
    lost = [...withoutShift(crs), ...missing];
    // The file declared no CRS: assumed WGS84, honestly flagged.
    crsAssumed = !!geom && crs === null;
    const select = geom ? inWgs84(from, geom.name, crs) : `SELECT * FROM ${from}`;
    await conn.run(`COPY (${select}) TO ${lit(artifact)} (FORMAT PARQUET)`);
    if (isTurned(crs)) await requireTurned(conn, artifact, { geometry: geom!.name, crs }, layer.name, number ?? undefined);
  } catch (error) {
    await removeAccountFile(artifact, { force: true });
    rethrowStorageFailure(error);
      if (isTrustedOperationRefusal(error)) throw error;
    throw unreadable(format, error);
  }

  try {
    await requireWhole(`read_parquet(${lit(artifact)})`);
    const measured = await measureArtifact(conn, artifact, geometryColumn);
    const { missing, misplaced } = measured.geometryColumn === null ? { missing: [], misplaced: false }
      : await unseenIn(conn, artifact, measured.geometryColumn, crsAssumed || format === "kml", layer.unshaped);
    return {
      ...measured,
      crsAssumed: measured.geometryColumn !== null && (crsAssumed || misplaced),
      missing: [...lost, ...missing],
    };
  } catch (error) {
    // A failure after COPY leaves a written artifact the caller has not
    // yet taken ownership of — no-residue means it goes here (review
    // round one).
    await removeAccountFile(artifact, { force: true });
    throw error;
  }
}

/**
 * Ingest a container-format file: one table per spatial layer, shared
 * group provenance, non-spatial members skipped and named in the answer.
 * Atomic as a group — a failing layer (or the registration) removes every
 * artifact the import built and registers nothing.
 */
export async function ingestSpatialFile(
  scope: AccountScope,
  sourcePath: string,
  originalFilename: string,
  provenance: IngestProvenance = { source: "upload", sourceParams: null },
  requestedName?: string,
  budget: IngestBudget = captureIngestBudget(),
  signal?: AbortSignal,
): Promise<IngestResult> {
  return withTrustedMutation({ kind: "import", name: "Spatial file import", signal }, async operation => {
    const deletionWork = admitAccountWork([requireAccountScope(scope)]);
    // The account's work is released after the import's removals, the last
    // cleanup to run.
    operation.defer(() => deletionWork.release());
    if (provenance?.projectId) requireFilingDestination(scope, provenance.projectId);
    const format = detectFormat(originalFilename) as GdalFormat;
    // The extraction folder is removed on the operation's cleanup path (see
    // prepareSource), never inline after the commit: a removal that stalled
    // or failed there would hold or replace the committed answer.
    const prepared = await prepareSource(format, sourcePath, originalFilename, scope.accountId, budget);
    return withConnection(async (conn) => {
      const { spatial, skipped } = await enumerateLayers(
        conn,
        format,
        prepared,
      );
      if (spatial.length === 0) {
        const named = skipped.map((s) => `"${s.layer}"`).join(", ");
        throw malformed(
          format,
          `the file contains no spatial layers${named ? ` (skipped: ${named})` : ""}`,
        );
      }

      const base = requestedName?.trim() || originalFilename;
      const group = spatial.length > 1 ? randomUUID() : null;
      const built: {
        layer: SpatialLayer;
        id: string;
        relFile: string;
        artifact: string;
        meta: import("./ingest").ArtifactMeta;
        desired: string;
      }[] = [];
      try {
        for (const layer of spatial) {
          const id = randomUUID();
          const relFile = path.join("tables", `${id}.parquet`);
          const artifact = path.join(dataDir(), relFile);
    registerAccountFile(scope.accountId, artifact);
          const meta = await buildLayerArtifact(conn, format, layer, artifact);
          built.push({
            layer,
            id,
            relFile,
            artifact,
            meta,
            desired: group ? `${base.replace(/\.[^.]*$/, "")}_${layer.name}` : base,
          });
        }

        const db = metadataDb();
        const now = new Date().toISOString();
        const tables = db.transaction(() => {
          requireLinkImportRule(scope, provenance, db);
          operation.assertCanCommit();
          const out: DataTable[] = [];
          for (const b of built) {
            const record: DataTable = {
              id: b.id,
              name: deriveTableName(b.desired, ownedTableNames(scope, db)),
              sourceFilename: originalFilename,
              format,
              file: b.relFile,
              geometryColumn: b.meta.geometryColumn,
              geometryType: b.meta.geometryType,
              crsAssumed: b.meta.crsAssumed,
              // Container formats are never the CSV road.
              headerSuspect: false,
              rowCount: b.meta.rowCount,
              createdAt: now,
              source: provenance.source,
              sourceParams: {
                ...(provenance.sourceParams ?? {}),
                layer: b.layer.name,
                ...(group ? { group } : {}),
              },
              importedAt: now,
            };
            insertTable(scope, record, db);
            // Every table of a container files together — one
            // membership failure rolls the whole group's registration
            // back, the road's own atomicity.
            if (provenance.projectId) fileOwnedTable(scope, record.id, provenance.projectId, db);
            out.push(record);
          }
          return out;
        })();
        operation.markCommitted();
        const ofKml = prepared.kml ? lackingOfKml(prepared.kml, built.reduce((rows, { meta }) => rows + meta.rowCount, 0)) : [];
        return { tables, skipped: [...skipped, ...built.flatMap(({ layer, meta }) => lacking(layer.name, meta.missing)), ...lacking(originalFilename, ofKml)] };
      } catch (error) {
        operation.refuseIfFinal(error);
        // No partial state, extended to groups: every artifact this import
        // built goes before the error surfaces.
        for (const b of built) await removeAccountFile(b.artifact, { force: true });
        throw error;
      }
    });
  });
}

/** A file import's operation, on whichever road admits it first. */
function fileImport(budget: IngestBudget, signal?: AbortSignal): TrustedOperationOptions {
  return { kind: "import", name: "File import", signal, budgetMs: budget.dataProcessingTimeoutMs };
}

/**
 * The one ingest entry both roads call (formats behave identically
 * across upload and URL import): container formats fan out, everything
 * else takes the existing single-table road unchanged.
 */
export async function ingestSource(
  scope: AccountScope,
  sourcePath: string,
  originalFilename: string,
  provenance?: IngestProvenance,
  requestedName?: string,
  budget: IngestBudget = captureIngestBudget(),
  signal?: AbortSignal,
): Promise<IngestResult> {
  return withTrustedMutation(fileImport(budget, signal), async () => {
    requireAccountScope(scope);
    if (provenance?.projectId) requireFilingDestination(scope, provenance.projectId);
    const format = detectFormat(originalFilename);
    if (isGdalFormat(format)) {
      return ingestSpatialFile(
        scope,
        sourcePath,
        originalFilename,
        provenance,
        requestedName,
        budget,
      );
    }
    const { table, missing } = await importFile(
      scope,
      sourcePath,
      originalFilename,
      provenance,
      requestedName,
    );
    return { tables: [table], skipped: lacking(originalFilename, missing) };
  });
}

/**
 * Import a received upload. The import owns the received file from here and
 * removes it on its cleanup path, never inline after the commit: a removal
 * that failed there would replace the committed answer, so a retry would add
 * a second dataset, and one that stalled would hold the answer.
 */
export async function ingestUpload(
  scope: AccountScope,
  upload: ReceivedUpload,
  provenance: IngestProvenance,
  signal?: AbortSignal,
): Promise<IngestResult> {
  return withTrustedMutation(fileImport(upload.budget, signal), async operation => {
    try {
      return await ingestSource(scope, upload.tmpPath, upload.filename, provenance, undefined, upload.budget, signal);
    } finally {
      // Registered after the import's own cleanup, so it runs first, while
      // a spatial import still holds the account's work.
      operation.defer(() => removeAccountFile(upload.tmpPath, { force: true }));
    }
  });
}

/**
 * The wire shape of an import answer: the single-table formats answer with
 * the table, and with `skipped` where it lacks something of the file; container
 * formats carry the same object for the first table plus the full
 * enumeration — every table created, every member skipped and why.
 */
export function toIngestResponse(
  result: IngestResult,
): DataTable | (DataTable & { tables?: DataTable[]; skipped: SkippedLayer[] }) {
  const first = result.tables[0];
  if (!isGdalFormat(first.format)) return result.skipped.length ? { ...first, skipped: result.skipped } : first;
  return { ...first, tables: result.tables, skipped: result.skipped };
}

/** Every member of a url-import group, by any member's group id. Mirrors
 * the OSM group helper; the refresh road treats the group as one unit. */
export function urlGroupMembers(scope: AccountScope, group: string): DataTable[] {
  return listOwnedTables(scope).filter(
    (t) => t.source === "url" && t.sourceParams?.group === group,
  );
}
