import { counted } from "@/lib/counted";
import { serverAdvice } from "@/lib/settings/remedy";

/**
 * What a layer says when it cannot draw: it has more in it than one drawing
 * takes, and its type cannot come in parts, or this server cannot make the
 * parts. Each sentence says how much there is, how much there may be, and
 * what makes it fit. Copy only; the decisions stay with the caller.
 */

const count = (n: number) => n.toLocaleString("en-US");

/** An amount of data as a person reads it. The limits are whole megabytes
 * unless whoever runs the server chose another number. */
export function dataSize(bytes: number): string {
  if (bytes < 1024) return `${count(bytes)} bytes`;
  if (bytes < 1024 * 1024) return `${count(Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? Number(mb.toFixed(1)) : count(Math.round(mb))} MB`;
}

/** Over Bytes drawn per layer, with the count of its features within theirs. */
const overByteLimit = (limit: number) => `This layer has more data than the ${dataSize(limit)} that one layer can draw`;

/** What a type draws all of at once, in a sentence. */
const AS: Record<string, string> = { icon: "as icons", cluster: "in clusters", heatmap: "as a heatmap" };

export function renderCapRefusal(
  kind: { aggregated: boolean; od: boolean; vizType: string },
  featureCount: number,
  capFeatures: number,
): string {
  const n = count(featureCount);
  const cap = count(capFeatures);
  if (kind.aggregated) {
    return `This layer has ${n} cells, more than the ${cap} that one layer can draw. Choose a larger cell size.`;
  }
  if (kind.od) {
    return `This layer has ${n} rows from an origin to a destination, more than the ${cap} that one layer can draw. Filter it, or summarize the rows in its SQL.`;
  }
  return `This layer has ${n} points, more than the ${cap} that can be drawn ${AS[kind.vizType] ?? "in this way"}. Filter it, or draw it as hex bins or a grid.`;
}

/** A template's layer over the cap: it has no tiles of its own, and a copy
 * is a map of the person's, which tiles. */
export function templateRenderCapRefusal(featureCount: number, capFeatures: number): string {
  return `This layer has ${count(featureCount)} features, more than the ${count(capFeatures)} that a template can draw. Make a copy to draw all of them.`;
}

/** A slider preview over the byte limit: nothing previews, and the layer
 * draws its settled answer once the slider is released. */
export function sliderPreviewBytesRefusal(limit: number): string {
  return `This layer is too large to follow the slider: it has more data than the ${dataSize(limit)} that can be drawn at once. The map shows the change when you let go.`;
}

/** A template's layer over the byte limit: as over the cap, a copy tiles. */
export function templateRenderBytesRefusal(limit: number): string {
  return `This layer has more data than the ${dataSize(limit)} that a template can draw for one layer. Make a copy to draw all of it.`;
}

/** No tile builder for a layer over the cap, or, when `overBytes` names
 * the byte limit, over that limit with its count within the cap. */
export function tilerUnavailable(featureCount: number, overBytes?: number): string {
  const over = overBytes === undefined
    ? `This layer has ${count(featureCount)} features, more than can be drawn at once`
    : overByteLimit(overBytes);
  return `${over}, and this server cannot split it into parts. Filter it, or ${serverAdvice("install the tile builder (tippecanoe)")}.`;
}

/** Why a layer's tiles were not made: a stage of it took longer than it may. */
export const tilesTookTooLong = (limitMs: number): string =>
  `Preparing this layer for the map took longer than ${counted(Math.round(limitMs / 1000), "second")}. Filter it, or ${serverAdvice("raise DEZFIL_TILE_BUILD_TIMEOUT_S")}.`;

/** The refusal of a layer's answer over the byte limit, with the variable
 * that raises it for whoever runs the server. */
export function layerBytesRefusal(limit: number): string {
  return `${overByteLimit(limit)}. Filter or summarize it, or ${serverAdvice("raise DEZFIL_RENDER_CAP_BYTES and restart")}.`;
}

/** Why a table's own map stays empty: more features than one map draws, or
 * more data in them. `sample` is how many features were asked for. */
export const tableOverCount = (rows: number, cap: number): string =>
  `This table has ${count(rows)} features, more than the ${count(cap)} that can be drawn here.`;
export const tableOverBytes = (limit: number, sample: number | null): string =>
  `${sample === null ? "This table has" : `The first ${count(sample)} features of this table have`} more data than the ${dataSize(limit)} that can be drawn here.`;

/** Why the features of an import are not shown before it: what they are part
 * of has more data than one preview takes. The import has no such limit. */
export const previewOverBytes = (what: "query" | "selection", limit: number): string =>
  `This ${what} has more data than the ${dataSize(limit)} that can be shown before an import. You can still import it.`;

/** Why a sketch cannot be edited: its shapes no longer fit into one answer. */
export const sketchOverBytes = (limit: number): string =>
  `This sketch has more data than the ${dataSize(limit)} that can be edited at once. ${serverAdvice("Raise DEZFIL_RENDER_CAP_BYTES and restart to edit it.", "Draw in a new layer, or ask whoever runs this server.")}`;
