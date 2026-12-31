import { factsOf } from "@/lib/metadata/document-facts";
import { requireRequestScope } from "@/lib/auth/scope-http";
import { NextResponse } from "next/server";
import { ApiError, errorResponse } from "@/lib/api/errors";
import { DatasetUnavailable } from "@/lib/query/engine-message";
import { mapWithLayers } from "@/lib/map-service";
import { baseFields } from "@/lib/layer-service";
import {
  publishedFieldsStatement,
  type PublishedFieldsStatement,
} from "@/lib/publish/published-fields";

type Params = { params: Promise<{ id: string }> };

interface LayerStatement extends Partial<PublishedFieldsStatement> {
  layerId: string;
  name: string;
  /** A hidden layer shares nothing — it is absent from the published
   * surface entirely, and the statement says so instead of deriving a
   * set no wire will carry. */
  hidden?: boolean;
  /** Why readers will not see the layer, where that is known. */
  unseen?: "hidden" | "unavailable" | "failed";
  /** Present when the layer's SQL cannot be described right now — the
   * statement degrades per layer, the rest of the map keeps answering. */
  error?: string;
}

/** Readers see what the map's owner can open. A layer whose query names
 * something else, or does not run, is not drawn for them either; one that a
 * busy server could not look at may well be. */
const unseenFor = (error: unknown): Pick<LayerStatement, "unseen"> =>
  error instanceof DatasetUnavailable ? { unseen: "unavailable" }
    : error instanceof ApiError && (error.code === "sql_error" || error.code === "table_missing") ? { unseen: "failed" } : {};

/**
 * What each layer will share when this map is published: the effective
 * published field set, its mode, and what an explicit list could add. The
 * publish surface renders exactly this — the statement is the API's, so a
 * headless caller reads the same truth the UI shows.
 */
export async function GET(request: Request, { params }: Params) {
  try {
    const scope = requireRequestScope(request);
    const { id } = await params;
    const map = mapWithLayers(scope, id);
    const layers: LayerStatement[] = await Promise.all(
      map.layers.map(async (layer): Promise<LayerStatement> => {
        if (!layer.visible) {
          return {
            layerId: layer.id,
            name: layer.name,
            hidden: true,
            unseen: "hidden",
            fields: [],
          };
        }
        try {
          const columns = (await baseFields(scope, layer, request.signal)).map(
            (f) => f.name,
          );
          return {
            layerId: layer.id,
            name: layer.name,
            ...publishedFieldsStatement(layer, map, columns),
          };
        } catch (error) {
          return {
            layerId: layer.id,
            name: layer.name,
            ...unseenFor(error),
            error:
              error instanceof Error
                ? error.message
                : "The layer's fields could not be resolved.",
          };
        }
      }),
    );
    return NextResponse.json({ ...factsOf(map), layers });
  } catch (error) {
    return errorResponse(error);
  }
}
