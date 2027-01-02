import { readFile } from "node:fs/promises";
import { collectPictureEvaluation } from "@/lib/pictures/inputs";
import { largeBodyText } from "@/lib/api/json-body";
import { privateTileAccess } from "@/lib/tiles/access";
import { privateResponse } from "@/lib/auth/http";
import { resourceAbsent } from "@/lib/auth/owned-resource";
import { requireRequestScope } from "@/lib/auth/scope-http";
import { NextResponse } from "next/server";
import { ApiError, errorResponse } from "@/lib/api/errors";
import { requireLayer, renderLayer } from "@/lib/layer-service";
import { holdsDrawing, layerDrawing } from "@/lib/layer-drawing";
import { drawingResponse, takesDrawing } from "@/lib/drawing-wire/http";
import { readyDrawing, type ReadyDrawing } from "@/lib/templates/ready-drawings";
import { settledLayers } from "@/lib/query/settled-sql";
import { asksPreview, previewReader, withinReach } from "@/lib/publish/map-preview";
import { readerDrawing } from "@/lib/publish/reader-requests";
import { renderLayerWithSelections } from "@/lib/widget-service";
import { isValidFilters } from "@/lib/viz";

type Params = { params: Promise<{ id: string }> };

/** An answer a browser may keep and asks again before each use. Which form it
 * has is the asker's choice. */
const keptUnder = (tag: string) => ({ etag: tag, "cache-control": "private, no-cache", vary: "accept, accept-encoding" });

/** A drawing from the image as the answer, or null where its file does not
 * read, and the layer is then drawn. */
async function readyAnswer(request: Request, ready: ReadyDrawing): Promise<Response | null> {
  const packed = await readFile(ready.file).catch(() => null);
  return packed && drawingResponse(request, packed, keptUnder(ready.tag));
}

/**
 * Render data (GeoJSON) for one layer. A layer that cannot render — deleted
 * table, over the cap — returns ok:false with a reason, not an HTTP error,
 * so the rest of a map keeps working. Anyone who reaches the map reads it,
 * evaluated in the map's home within the reader's reach; a tile archive is
 * served to a reader who can reach everything it drew, and anyone else's
 * render prepares one in their own reach.
 *
 * An inline answer goes out under a tag that names everything it was drawn
 * from (layer-drawing.ts). The browser may keep it and asks again on every
 * use: the reader's access is checked first, as for any read, and one who
 * holds the current drawing gets 304 before anything is drawn. Every other
 * answer (tiles, a refusal, a query that would answer otherwise by itself,
 * a drawing something changed under) is never kept.
 *
 * The app's own pages also take a layer in the compact form (drawing-wire).
 * A layer that draws what one of the shipped templates draws is answered to
 * them with the drawing the image holds (ready-drawings.ts), under that
 * drawing's own tag and after the same checks.
 */
export async function GET(request: Request, { params }: Params) {
  try {
    const scope = requireRequestScope(request);
    const { id } = await params;
    const layer = requireLayer(scope, id);
    const drawing = layerDrawing(scope, layer);
    const ready = drawing && takesDrawing(request) ? await readyDrawing(scope, layer, drawing.context) : null;
    if (ready && holdsDrawing(request, ready)) return new NextResponse(null, { status: 304, headers: keptUnder(ready.tag) });
    const answered = ready && await readyAnswer(request, ready);
    if (answered) {
      requireLayer(scope, id);
      return answered;
    }
    const kept = drawing && keptUnder(drawing.tag);
    if (kept && holdsDrawing(request, drawing)) return new NextResponse(null, { status: 304, headers: kept });
    let settled = false, json: Buffer<ArrayBuffer> | undefined;
    const render = await collectPictureEvaluation(scope, id, () => renderLayer(scope, layer, request.signal, {
      tileAccess: privateTileAccess(scope, id), drawings: true, written: (text) => { json = text; },
      ...(drawing ? { context: drawing.context, drawn: async (conn, mode) => { settled = mode === "inline" && await settledLayers(conn, [layer]); } } : {}),
    }));
    const after = requireLayer(scope, id);
    // An evaluation can still be refused once its answer is written.
    const drawn = render.ok && render.mode === "inline";
    const answer = drawn && json ? new NextResponse(json, { headers: { "content-type": "application/json" } }) : NextResponse.json(render);
    if (!drawn || !kept || !settled || layerDrawing(scope, after)?.tag !== drawing.tag) return privateResponse(answer);
    for (const [name, value] of Object.entries(kept)) answer.headers.set(name, value);
    return answer;
  } catch (error) {
    return privateResponse(errorResponse(error));
  }
}

/**
 * Render with an ephemeral selection set — the settle lane for computed
 * visualizations (hexbin, grid, cluster, heatmap): cells re-bin and clusters
 * recount under the selections, with zero writes. The body carries
 * pre-resolved filters; they pass the stored-filter validation and compile
 * through the same escaping. With `preview` it answers what the map's
 * published page would, in the caller's reach.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const scope = requireRequestScope(request);
    const { id } = await params;
    let body: Record<string, unknown> = {};
    try {
      const text = await largeBodyText(request);
      if (text) body = JSON.parse(text) as Record<string, unknown>;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError("invalid_request", "Expected a JSON body.", 400);
    }
    if (asksPreview(body)) {
      const render = await withinReach(scope, () => readerDrawing(body, id, () => previewReader(scope, requireLayer(scope, id).mapId), request.signal));
      if (!render) throw resourceAbsent();
      return privateResponse(NextResponse.json(render));
    }
    const selections = body.selections ?? [];
    if (!isValidFilters(selections)) {
      throw new ApiError(
        "invalid_request",
        "selections must be a list of filters: { field, kind: range | " +
          "timerange | values, … }.",
        400,
      );
    }
    const layer = requireLayer(scope, id);
    const render = await renderLayerWithSelections(scope, layer, selections, request.signal, { tileAccess: privateTileAccess(scope, id) });
    requireLayer(scope, id);
    return NextResponse.json(render);
  } catch (error) {
    return errorResponse(error);
  }
}
