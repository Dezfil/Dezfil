import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api/errors";
import { readOvertureReleases } from "@/lib/overture/releases";

/** Available Overture releases, newest first, with where the list comes from
 * and when it was read (honest picker). */
export async function GET(request?: Request) {
  try {
    const { releases, source, readAt } = await readOvertureReleases({ signal: request?.signal });
    return NextResponse.json({ releases, latest: releases[0], source, readAt });
  } catch (error) {
    return errorResponse(error);
  }
}
