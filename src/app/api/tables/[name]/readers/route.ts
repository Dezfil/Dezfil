import { NextResponse } from "next/server";
import { ApiError, errorResponse } from "@/lib/api/errors";
import { requireRequestScope } from "@/lib/auth/scope-http";
import { readTableReaders } from "@/lib/table-readers";

type Params = { params: Promise<{ name: string }> };

/** What reads one of the caller's own tables, asked before deleting it. A
 * list that could not be completed is given only to a caller who asked for
 * one. The request's departure stops the scan. */
export async function GET(request: Request, { params }: Params) {
  try {
    const scope = requireRequestScope(request);
    const { name } = await params;
    const allowed = new URL(request.url).searchParams.get("allowIncomplete") ?? "false";
    if (allowed !== "true" && allowed !== "false") throw new ApiError("invalid_request", '"allowIncomplete" is true or false.', 400);
    return NextResponse.json(await readTableReaders(scope, name, { signal: request.signal, allowIncomplete: allowed === "true" }));
  } catch (error) {
    return errorResponse(error);
  }
}
