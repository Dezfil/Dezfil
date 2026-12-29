import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api/errors";
import { requireRequestScope } from "@/lib/auth/scope-http";
import { importStart } from "@/lib/import-start";

/** Where an area to import starts: around the caller's data, or a project's. */
export async function GET(request: Request) {
  try {
    const scope = requireRequestScope(request);
    return NextResponse.json(await importStart(scope, new URL(request.url).searchParams.get("project")));
  } catch (error) { return errorResponse(error); }
}
