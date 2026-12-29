import { privateResponse } from "@/lib/auth/http";
import { requireRequestScope } from "@/lib/auth/scope-http";
import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api/errors";
import { parsePreviewTheme, previewMap } from "@/lib/publish/map-preview";

type Params = { params: Promise<{ id: string }> };

/**
 * The map as its published page would show it, for whoever is signed in and
 * reaches the map, in their own reach (map-preview.ts). A read: it changes
 * nothing about the map, and its answer is made for this request and kept
 * nowhere.
 */
export async function GET(request: Request, { params }: Params) {
  try {
    const scope = requireRequestScope(request);
    const { id } = await params;
    const theme = parsePreviewTheme(new URL(request.url).searchParams.get("theme"));
    return privateResponse(NextResponse.json(await previewMap(scope, id, theme, request.signal)));
  } catch (error) {
    return privateResponse(errorResponse(error));
  }
}
