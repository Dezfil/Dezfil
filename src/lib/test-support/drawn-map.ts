import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { vi } from "vitest";
import { resetQueryInstance } from "@/lib/duckdb";
import { retirementsSettled } from "@/lib/ingest/retire";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { fileMap } from "@/lib/metadata/projects";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import type { HistoryTarget } from "@/lib/history-targets";
import type { LayerRenderData } from "@/lib/layer-render";
import type { DrawingChange } from "@/lib/sketch/version";
import { testAccountRequest, testAccountScope } from "./accounts";
import { shareProject } from "./sharing";

/**
 * Two people drawing on one map, through the routes a program uses. Ada owns
 * the map, which is filed in her project; Bob is an editor there, Vi a
 * viewer. What is stored is read from the store and from the features read,
 * never from what a change answered.
 */

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>;
type Load = () => Promise<Record<string, unknown>>;
export interface Answer<T = Record<string, unknown>> { status: number; body: T }
export interface Drawn { table: string; tableId: string; layerId: string; layerName: string; featureId: string; editRevision: string; historyStep: { mapId: string; id: string } | null; drawing: DrawingChange }
export interface Shape { id: string; kind: string; geometry: { type: string; coordinates: unknown } }
export interface History { canUndo: boolean; canRedo: boolean; editRevision: string; undoTarget: HistoryTarget | null; redoTarget: HistoryTarget | null }
export type Way = "undo" | "redo";

export const point = (lng: number, lat = 52.5) => ({ kind: "point", geometry: { type: "Point", coordinates: [lng, lat] } });
export const square = (lng: number, side = 0.1) => ({ kind: "polygon", geometry: { type: "Polygon",
  coordinates: [[[lng, 52], [lng + side, 52], [lng + side, 52 + side], [lng, 52 + side], [lng, 52]]] } });

const route = {
  sketches: () => import("@/app/api/maps/[id]/sketches/route"),
  features: () => import("@/app/api/sketches/[name]/features/route"),
  feature: () => import("@/app/api/sketches/[name]/features/[featureId]/route"),
  sketch: () => import("@/app/api/sketches/[name]/route"),
  table: () => import("@/app/api/tables/[name]/route"),
  layer: () => import("@/app/api/layers/[id]/route"),
  render: () => import("@/app/api/layers/[id]/render/route"),
  map: () => import("@/app/api/maps/[id]/route"),
  history: () => import("@/app/api/maps/[id]/history/route"),
  undo: () => import("@/app/api/maps/[id]/undo/route"),
  redo: () => import("@/app/api/maps/[id]/redo/route"),
} satisfies Record<string, Load>;

async function call<T = Record<string, unknown>>(account: string, load: Load, params: Record<string, string>, method: string,
  { body, headers = {}, query = {} }: { body?: unknown; headers?: Record<string, string>; query?: Record<string, string> } = {}): Promise<Answer<T>> {
  const request = testAccountRequest(new Request(`http://instance.test/api/drawn?${new URLSearchParams(query)}`, { method,
    headers: { "content-type": "application/json", ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), undefined, account);
  const response = await ((await load())[method] as Handler)(request, { params: Promise.resolve(params) });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : null) as T };
}

const revision = (mapId: string) => readDocumentRevision({ kind: "map", id: mapId })!.editRevision!;
const basis = (mapId: string) => ({ "X-Edit-Revision": revision(mapId) });

export async function drawnMap() {
  const directory = await mkdtemp(path.join(process.env.DEZFIL_DATA_DIR!, "drawn-map-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory);
  closeMetadataDb(); resetQueryInstance();
  for (const id of ["ada", "bob", "vi"]) testAccountScope(undefined, id);
  shareProject("ada", "P", [["bob", "editor"], ["vi", "viewer"]]);
  const mapId = createMap(testAccountScope(undefined, "ada"), "Survey").id;
  fileMap(mapId, "P");
  const api = {
    directory, mapId, call, route,
    revision: (map = mapId) => revision(map),
    /** The first shape, which makes the layer and its table. */
    draw: (account: string, feature: unknown, map = mapId) =>
      call<Drawn>(account, route.sketches, { id: map }, "POST", { body: { feature }, headers: basis(map) }),
    add: (account: string, table: string, feature: unknown, headers?: Record<string, string>) =>
      call<Pick<Drawn, "featureId" | "historyStep" | "drawing">>(account, route.features, { name: table }, "POST", { body: { feature }, headers }),
    move: (account: string, table: string, featureId: string, vertexIndex: number, position: [number, number]) =>
      call<Pick<Drawn, "historyStep" | "drawing">>(account, route.feature, { name: table, featureId }, "PATCH", { body: { vertexIndex, position } }),
    erase: (account: string, table: string, featureId: string) =>
      call<Pick<Drawn, "historyStep" | "drawing">>(account, route.feature, { name: table, featureId }, "DELETE"),
    rename: (account: string, name: string, map = mapId, headers: Record<string, string> = {}) =>
      call(account, route.map, { id: map }, "PATCH", { body: { name }, headers: { ...basis(map), ...headers } }),
    removeLayer: (account: string, layerId: string, map = mapId) =>
      call(account, route.layer, { id: layerId }, "DELETE", { headers: basis(map) }),
    history: async (account: string, map = mapId) =>
      (await call<History>(account, route.history, { id: map }, "GET")).body,
    /** What the page asks to draw a layer. */
    render: async (account: string, layerId: string) =>
      (await call<LayerRenderData>(account, route.render, { id: layerId }, "GET")).body,
    /** One undo or redo, naming the step the history read names, or `step`,
     * and the version of the drawing that was seen, where one is given. */
    replay: async (account: string, way: Way, options: { step?: string | null; revision?: string; map?: string; version?: string } = {}) => {
      const map = options.map ?? mapId;
      const step = options.step === undefined ? (await api.history(account, map))[`${way}Target`]?.steps[0]?.id : options.step;
      return call<Record<string, unknown> & { history: History; drawing?: DrawingChange; error?: { code: string; message: string } }>(account, route[way], { id: map }, "POST",
        { headers: { "X-Edit-Revision": options.revision ?? revision(map), ...(step ? { "X-History-Step": step } : {}),
          ...(options.version === undefined ? {} : { "X-Drawing-Version": options.version }) } });
    },
    /** The shapes as anybody who reaches the table reads them. */
    shapes: async (account: string, table: string) =>
      (await call<{ features: Shape[] }>(account, route.features, { name: table }, "GET")).body.features,
    steps: (map = mapId) => (metadataDb().prepare("SELECT * FROM map_history WHERE map_id = ? ORDER BY seq").all(map) as Record<string, unknown>[])
      .map((row) => ({ id: row.id as string, seq: row.seq as number, scope: row.scope as string, target: row.target_id as string,
        table: (row.table_id ?? null) as string | null, op: row.op as string, before: row.before as string | null, after: row.after as string | null,
        group: row.group_id as string | null, author: row.author_id as string })),
    cursor: (map = mapId) => (metadataDb().prepare("SELECT history_cursor AS cursor FROM maps WHERE id = ?").get(map) as { cursor: number }).cursor,
    table: (id: string) => metadataDb().prepare("SELECT * FROM data_tables WHERE id = ?").get(id) as { file: string; row_count: number } | undefined,
    close: async () => {
      await retirementsSettled();
      closeMetadataDb(); resetQueryInstance(); vi.unstubAllEnvs();
      await rm(directory, { recursive: true, force: true });
    },
  };
  return api;
}
export type DrawnMap = Awaited<ReturnType<typeof drawnMap>>;
