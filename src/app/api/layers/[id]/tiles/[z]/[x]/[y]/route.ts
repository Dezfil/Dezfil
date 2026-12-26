import { privateResponse } from "@/lib/auth/http";
import { requireRequestScope } from "@/lib/auth/scope-http";
import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api/errors";
import { requireLayer } from "@/lib/layer-access";
import { holdsDrawing } from "@/lib/layer-drawing";
import { readPrivateTile } from "@/lib/tiles/private-service";

type Params = { params: Promise<{ id: string; z: string; x: string; y: string }> };

function coordinate(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

/**
 * One vector tile of a tiled layer. A spot the archive does not cover is an
 * empty tile (204), not an error. Everyone who reaches the map may be
 * served the archive when they can reach every dataset it recorded drawing;
 * anyone else, and anyone at all for an archive whose evidence names another
 * build, gets the tiles' named failure (404).
 *
 * The reader's own browser may keep a tile, under a tag that names the
 * archive's build, and asks again on every use, so the same checks decide
 * each time: one who holds the current tile gets 304 without its bytes, a
 * layer built again is sent anew, and a layer that is gone or out of the
 * reader's reach is refused. The version in the address changes with every
 * build too, but it says nothing about who may still read.
 */
export async function GET(request: Request, { params }: Params) {
  try {
    const scope = requireRequestScope(request);
    const { id, z, x, y } = await params;
    requireLayer(scope, id);
    const [tz, tx, ty] = [coordinate(z), coordinate(x), coordinate(y)];
    if (tz === null || tx === null || ty === null) {
      return privateResponse(new NextResponse(null, { status: 204 }));
    }
    const { tag, held, bytes } = await readPrivateTile(scope, id, tz, tx, ty, (named) => holdsDrawing(request, { tag: named }));
    const answer = held ? new NextResponse(null, { status: 304 })
      : bytes ? new NextResponse(Buffer.from(bytes), { headers: { "content-type": "application/vnd.mapbox-vector-tile" } })
        : new NextResponse(null, { status: 204 });
    if (tag === null) return privateResponse(answer);
    answer.headers.set("etag", tag);
    answer.headers.set("cache-control", "private, no-cache");
    return answer;
  } catch (error) {
    return privateResponse(errorResponse(error));
  }
}
