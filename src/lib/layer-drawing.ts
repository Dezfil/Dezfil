import { createHash, randomUUID } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { accountMaterialAvailable } from "@/lib/auth/account-deletion-admission";
import type { AccountScope } from "@/lib/auth/scope";
import { dataDir } from "@/lib/config";
import type { PrivateMapContext } from "@/lib/field-dependencies";
import { privateContextOf } from "@/lib/layer-render-fields";
import { limits } from "@/lib/limits";
import type { Layer } from "@/lib/metadata/maps";
import type { Namespace } from "@/lib/query/bindings";
import { contextOf, layerEvaluation } from "@/lib/query/context";
import { namespaceFor } from "@/lib/query/namespace";

/**
 * What one reader's drawing of a layer is made from, as the entity tag its
 * inline answer goes out under. A browser that holds the answer names the
 * tag, and is told nothing changed before anything is drawn.
 *
 * The tag names every input of the render and is made afresh for each
 * request, so nothing has to be told that something changed:
 *  - what draws: this build of the server, and the engine's time zone;
 *  - the layer as stored: its SQL, style, filters, type and field lists;
 *  - its map's timeline and widgets, which decide the filters left to the
 *    canvas and the fields carried. The render is given these same ones;
 *  - the limits it draws within;
 *  - who reads, and every name the SQL could bind for them: each dataset in
 *    their reach with its owner, its artifact, the column its geometry is in
 *    and the artifact's size and time on disk. All of them rather than those
 *    the SQL names, since a new or renamed dataset can take over a name.
 *
 * What the data does not decide has no place here: a query that reads the
 * clock or draws random rows is never answered with a tag (settled-sql.ts).
 */
export interface LayerDrawing {
  tag: string;
  /** The map's state the tag names, for the render to draw from. */
  context: PrivateMapContext;
}

/** What draws a layer: in the container image, whose build and engine
 * extensions are fixed, that build, so a tag outlives a restart; anywhere
 * else this run of the server. */
export function imageIdentity(): string | null {
  const extensions = process.env.DUCKDB_EXTENSION_DIR;
  if (process.env.NODE_ENV !== "production" || !extensions) return null;
  try {
    const build = readFileSync(path.join(/* turbopackIgnore: true */ process.cwd(), ".next", "BUILD_ID"), "utf8");
    const files = readdirSync(extensions, { recursive: true, encoding: "utf8" }).sort().map((name) => {
      const { size, mtimeMs } = statSync(path.join(extensions, name));
      return [name, size, mtimeMs];
    });
    return JSON.stringify([build, process.versions.node, files]);
  } catch { return null; }
}
let drawnBy: string | undefined;

/** An artifact as it is on disk. The app never writes one twice; a file put
 * in its place by hand is another input. */
function artifactStamp(file: string): readonly number[] | null {
  const found = statSync(path.join(dataDir(), file), { throwIfNoEntry: false });
  return found ? [found.size, found.mtimeMs] : null;
}

/** The entity tag of an answer drawn from these inputs, by this build and in
 * this time zone, within the limits a layer is drawn in. */
export function drawingTag(inputs: readonly unknown[]): string {
  const all = [
    drawnBy ??= imageIdentity() ?? randomUUID(),
    Intl.DateTimeFormat().resolvedOptions().timeZone,
    [limits.renderCapFeatures, limits.renderCapBytes],
    ...inputs,
  ];
  return `"${createHash("sha256").update(JSON.stringify(all)).digest("base64url")}"`;
}

/** The names an evaluation may bind as inputs of its answer: whose each is,
 * and the data that stands behind it now. Null when one of their owners is
 * going, whose data the evaluation is about to refuse. A template's artifacts
 * are named by their content, and may be brought in only as the drawing
 * starts, so those have no size and time to name. */
export function namedInputs({ home, datasets, outputs }: Namespace, byContent = false): unknown[] | null {
  if ([...new Set(datasets.map((dataset) => dataset.ownerId))].some((owner) => !accountMaterialAvailable(owner))) return null;
  return [
    home,
    datasets.map(({ id, name, ownerId, ownerSqlName, file, geometryColumn }) =>
      [id, name, ownerId, ownerSqlName, file, geometryColumn, byContent ? null : artifactStamp(file)]),
    [...outputs],
  ];
}

/** The layer's drawing for this reader now, or null when it goes out without
 * a tag: a map picture's own read must be drawn, since the picture records
 * what it drew, and an evaluation about to be refused must be refused. */
export function layerDrawing(scope: AccountScope, layer: Layer): LayerDrawing | null {
  if (scope.workKey) return null;
  const evaluation = layerEvaluation(scope, layer);
  const names = namedInputs(namespaceFor(evaluation), contextOf(evaluation).template !== undefined);
  if (!names) return null;
  const context = privateContextOf(layer.mapId);
  return { tag: drawingTag([scope.accountId, layer, context, ...names]), context };
}

/** Whether a request's If-None-Match names this tag. */
export function holdsDrawing(request: Request, drawing: Pick<LayerDrawing, "tag">): boolean {
  const of = (tag: string) => tag.trim().replace(/^W\//, "");
  return !!request.headers.get("if-none-match")?.split(",").some((named) => of(named) === of(drawing.tag));
}
