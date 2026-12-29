import { UNTITLED_MAP } from "@/lib/map-name";
import { largeJsonValue } from "@/lib/api/json-body";
import { requireRequestScope } from "@/lib/auth/scope-http";
import { NextResponse } from "next/server";
import { ApiError, errorResponse } from "@/lib/api/errors";
import { createMap, mapsOverview } from "@/lib/map-service";
import { mapPresence } from "@/lib/reach-presence";
import { importProjectId, projectScope } from "@/lib/project-scope";

/** List the maps the caller reaches (their own, and every map filed in a
 * project they own or belong to), each with its layer count, colors,
 * owner, SQL home and whether it has a card image the caller is served.
 * `?project=<id>` narrows to that project's, `?project=none` to the
 * caller's own unfiled maps, `?project=unreached` to their own in a project
 * they cannot open; an unknown or unreachable project answers not found. */
export async function GET(request: Request) {
  try {
    const scope = requireRequestScope(request);
    return NextResponse.json(await mapsOverview(scope, projectScope(request)));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Create a map — optionally filed into a project at birth:
 * an unknown project refuses and creates nothing. */
export async function POST(request: Request) {
  try {
    const scope = requireRequestScope(request);
    let name = UNTITLED_MAP;
    let projectId: string | null = null;
    try {
      const body = (await largeJsonValue(request)) as {
        name?: unknown;
        projectId?: unknown;
      };
      if (typeof body.name === "string") name = body.name;
      else if (body.name !== undefined) {
        throw new ApiError("invalid_request", "name must be a string.", 400);
      }
      projectId = importProjectId(body.projectId);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      // Empty body is fine — a default-named, unfiled map.
    }
    const map = createMap(scope, name, projectId);
    return NextResponse.json(
      { ...map, ...mapPresence(scope, map.id) },
      { status: 201 },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
