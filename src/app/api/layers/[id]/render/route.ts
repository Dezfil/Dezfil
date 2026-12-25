import { createHash, randomUUID } from "node:crypto";
import { collectPictureEvaluation } from "@/lib/pictures/inputs";
import { largeBodyText } from "@/lib/api/json-body";
import { privateTileAccess } from "@/lib/tiles/access";
import { privateResponse } from "@/lib/auth/http";
import { requireRequestScope } from "@/lib/auth/scope-http";
import { isTemplateDocumentId } from "@/lib/templates/ids";
import { NextResponse } from "next/server";
import { ApiError, errorResponse } from "@/lib/api/errors";
import { requireLayer, renderLayer } from "@/lib/layer-service";
import { renderLayerWithSelections } from "@/lib/widget-service";
import { isValidFilters } from "@/lib/viz";

/** A template's layer never changes under its version, whose number its id
 * carries, so one tag stands for its drawing as long as this server runs,
 * and a browser that holds it is answered without drawing it again. */
const RUN = randomUUID();
const templateLayerTag = (id: string) => `"${createHash("sha256").update(`${RUN} ${id}`).digest("base64url")}"`;

type Params = { params: Promise<{ id: string }> };

/**
 * Render data (GeoJSON) for one layer. A layer that cannot render — deleted
 * table, over the cap — returns ok:false with a reason, not an HTTP error,
 * so the rest of a map keeps working. Anyone who reaches the map reads it,
 * evaluated in the map's home within the reader's reach; a tile archive is
 * served to a reader who can reach everything it drew, and anyone else's
 * render prepares one in their own reach.
 */
export async function GET(request: Request, { params }: Params) {
  try {
    const scope = requireRequestScope(request);
    const { id } = await params;
    const layer = requireLayer(scope, id);
    if (isTemplateDocumentId(id)) {
      const tag = templateLayerTag(id);
      if (request.headers.get("if-none-match")?.split(",").some((named) => named.trim().replace(/^W\//, "") === tag)) {
        return new NextResponse(null, { status: 304, headers: { etag: tag, "cache-control": "private, no-cache" } });
      }
    }
    const render = await collectPictureEvaluation(scope, id, () => renderLayer(scope, layer, request.signal, { tileAccess: privateTileAccess(scope, id) }));
    requireLayer(scope, id);
    if (!isTemplateDocumentId(id)) return NextResponse.json(render);
    // Drawn whole, it stays as it is; tiles and a refusal are asked for anew.
    return render.ok && render.mode === "inline"
      ? NextResponse.json(render, { headers: { etag: templateLayerTag(id), "cache-control": "private, no-cache" } })
      : privateResponse(NextResponse.json(render));
  } catch (error) {
    return privateResponse(errorResponse(error));
  }
}

/**
 * Render with an ephemeral selection set — the settle lane for computed
 * visualizations (hexbin, grid, cluster, heatmap): cells re-bin and clusters
 * recount under the selections, with zero writes. The body carries
 * pre-resolved filters; they pass the stored-filter validation and compile
 * through the same escaping.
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
