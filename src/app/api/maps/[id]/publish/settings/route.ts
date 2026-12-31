import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api/errors";
import { requireRequestScope } from "@/lib/auth/scope-http";
import { parseSettingsChange } from "@/lib/publish/publish-body";
import { getPublicationSettings, savePublicationSettings } from "@/lib/publish/reader-choices";

type Params = { params: Promise<{ id: string }> };

/** What the map's owner chose for its readers, published or not. */
export async function GET(request: Request, { params }: Params) {
  try {
    const scope = requireRequestScope(request);
    const { id } = await params;
    return NextResponse.json(getPublicationSettings(scope, id));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Saves those choices without publishing the map. */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const scope = requireRequestScope(request);
    const { id } = await params;
    const change = await parseSettingsChange(request);
    return NextResponse.json(savePublicationSettings(scope, id, change));
  } catch (error) {
    return errorResponse(error);
  }
}
