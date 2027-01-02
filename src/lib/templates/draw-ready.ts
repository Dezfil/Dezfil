import { createHash } from "node:crypto";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants } from "node:zlib";
import type { AccountScope } from "@/lib/auth/scope";
import { decodeDrawing } from "@/lib/drawing-wire/decode";
import { encodeDrawing } from "@/lib/drawing-wire/encode";
import { differenceOf } from "@/lib/drawing-wire/same";
import { layerAnswer, type LayerRenderData } from "@/lib/layer-render";
import type { Layer } from "@/lib/metadata/maps";
import { layerEvaluation } from "@/lib/query/context";
import { namespaceFor } from "@/lib/query/namespace";
import { settledLayers } from "@/lib/query/settled-sql";
import { AGG_COUNT, isAggregated } from "@/lib/viz";
import { templateMapAnswer } from "./map-read";
import { queryKey, readyFile, READY_INDEX_FILE, READY_INDEX_FORMAT, shapeOf, timeZone, type ReadyEntry, type ReadyIndex } from "./ready-drawings";
import { residentTemplate } from "./resident";
import { readShippedIndexSync } from "./shipped-index";

/**
 * Draws every layer of the shipped templates once and writes the drawings the
 * server answers with (ready-drawings.ts), for the build of the image. Each
 * is drawn as a reader of the template would have it drawn, and is read back
 * from the compact form and compared before it counts. A layer that is not
 * answered inline, that draws something else each time or that the form
 * cannot hold gets none, and is drawn when it is asked for.
 */

export interface DrawnLayer { template: string; layer: string; bytes: number; packed: number; why?: string }

/** The bytes the JSON of the same answer has beside another layer's id, which
 * the limit counts too: an id is never this long. */
const OTHER_ID = 200;
const PACKED_AT_ONCE = 4;
const compress = promisify(brotliCompress);
const pack = (bytes: Buffer) => compress(bytes, { params: {
  [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY, [constants.BROTLI_PARAM_LGWIN]: constants.BROTLI_MAX_WINDOW_BITS,
  [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } });

/** The features an answer stands for: the rows in its cells, else its own. */
function heldBy(layer: Layer, features: readonly { properties: Record<string, unknown> }[]): number {
  return isAggregated(layer.viz) ? features.reduce((sum, { properties }) => sum + Number(properties[AGG_COUNT]), 0) : features.length;
}

export async function drawReadyDrawings(scope: AccountScope, target: string, build: string, told: (drawn: DrawnLayer) => void = () => {}): Promise<ReadyIndex> {
  const shipped = readShippedIndexSync();
  if (!shipped) throw new Error("The shipped templates' index does not read.");
  await mkdir(target, { recursive: true });
  for (const name of await readdir(target)) {
    if (name !== READY_INDEX_FILE && !name.endsWith(readyFile(""))) throw new Error(`The folder holds something else than drawings: ${name}`);
  }
  for (const name of await readdir(target)) await rm(path.join(target, name));
  // The next layers are drawn while the last ones are packed, which takes the
  // longer part of the time.
  const packing = new Set<Promise<void>>();
  const index: ReadyIndex = { format: READY_INDEX_FORMAT, build, zone: timeZone(), tables: {}, drawings: [] };
  for (const { id, version } of shipped.templates) {
    const resident = residentTemplate(id, version);
    if (!resident) throw new Error(`The shipped template ${id} does not read.`);
    for (const member of Object.keys(resident.record.measured)) {
      const { sha256, bytes } = resident.record.files[member];
      index.tables[sha256] = bytes;
    }
    const { timeline, widgets, layers } = templateMapAnswer(resident);
    for (const layer of layers) {
      const about = { template: id, layer: layer.name };
      const drawn = await draw(scope, layer, { timeline, widgets }, index.tables);
      if ("why" in drawn) { told({ ...about, bytes: 0, packed: 0, why: drawn.why }); continue; }
      const { entry, written } = drawn, place = index.drawings.push(entry) - 1;
      const packed = pack(written).then(async (packed) => {
        const file = createHash("sha256").update(packed).digest("hex");
        await writeFile(path.join(target, readyFile(file)), packed);
        index.drawings[place] = { ...entry, file };
        told({ ...about, bytes: entry.bytes - OTHER_ID, packed: packed.length });
      });
      const task: Promise<void> = packed.finally(() => packing.delete(task));
      packing.add(task);
      if (packing.size >= PACKED_AT_ONCE) await Promise.race(packing);
    }
  }
  await Promise.all(packing);
  await writeFile(path.join(target, READY_INDEX_FILE), `${JSON.stringify(index, null, 1)}\n`);
  return index;
}

async function draw(scope: AccountScope, layer: Layer, context: Parameters<typeof shapeOf>[1], tables: ReadyIndex["tables"]):
  Promise<{ entry: ReadyEntry; written: Buffer } | { why: string }> {
  let columns: string[] = [], settled = false, text: Buffer | undefined;
  const render = await layerAnswer(scope, layer, undefined, { context, drawings: true, written: (json) => { text = json; },
    drawn: async (conn, mode, names) => { columns = names; settled = mode === "inline" && await settledLayers(conn, [layer]); } });
  if (!render.ok || render.mode !== "inline") return { why: render.error?.message ?? "It is not answered inline." };
  if (!settled) return { why: "Its query does not give the same rows each time." };
  if (render.drawings) return { why: "It reads somebody's own drawing." };
  const query = await queryKey(layer.sql, namespaceFor(layerEvaluation(scope, layer)), tables);
  if (query === null) return { why: "Its query reads something else than the template's tables." };
  text ??= Buffer.from(JSON.stringify(render));
  const { layerId, ...answer } = JSON.parse(text.toString("utf8")) as LayerRenderData;
  const written = encodeDrawing(answer);
  if (!written) return { why: "The compact form does not hold its shapes." };
  const difference = differenceOf(decodeDrawing(new Uint8Array(written).buffer, layerId), { layerId, ...answer });
  if (difference) throw new Error(`${layer.id} does not come back from the compact form as it was: ${difference}`);
  const features = (answer.geojson as { features: { properties: Record<string, unknown> }[] }).features;
  return { entry: { query, columns, shape: shapeOf(layer, context, columns), features: features.length, held: heldBy(layer, features), bytes: text.length + OTHER_ID,
    tooLarge: answer.tooLargeFor !== undefined, file: "" }, written };
}
