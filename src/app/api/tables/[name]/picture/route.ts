import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { ApiError, errorResponse } from "@/lib/api/errors";
import { privateResponse } from "@/lib/auth/http";
import { requireRequestScope } from "@/lib/auth/scope-http";
import { addressDataset } from "@/lib/dataset-address";
import { tablePictures } from "@/lib/table-pictures/service";
import { isTablePictureTheme, tablePictureWidth, type TablePictureTheme } from "@/lib/table-pictures/shape";

type Params = { params: Promise<{ name: string }> };

function wantOf(request: Request): { theme: TablePictureTheme; width: number } {
  const query = new URL(request.url).searchParams;
  const theme = query.get("theme") ?? "light", width = query.get("width") ?? "1";
  if (!isTablePictureTheme(theme)) throw new ApiError("invalid_request", 'The theme must be "light" or "dark".', 400);
  if (!/^[1-9][0-9]{0,8}$/.test(width)) throw new ApiError("invalid_request", "The width must be a positive whole number of pixels.", 400);
  return { theme, width: Number(width) };
}

/** A table's small picture, as the table is now. Whether somebody may see it
 * is asked at every read and is whether they may read the table: the browser
 * may keep what it was sent, but asks again before it shows it. A picture
 * nobody has made yet is made while somebody asks for it, and the answer says
 * so; asking again brings it. */
export async function GET(request: Request, { params }: Params) {
  try {
    const scope = requireRequestScope(request), { name } = await params, want = wantOf(request);
    const { table, ownerId } = addressDataset(scope, name);
    const answer = await tablePictures().read(table, ownerId, want.theme, tablePictureWidth(want.width));
    if (answer.state !== "picture") return privateResponse(NextResponse.json(answer, { status: answer.state === "making" ? 202 : 200 }));
    const etag = `"${createHash("sha256").update(answer.bytes).digest("base64url")}"`;
    const headers = { etag, "cache-control": "private, no-cache", vary: "Cookie" };
    const held = request.headers.get("if-none-match")?.split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag);
    if (held) return new NextResponse(null, { status: 304, headers });
    return new NextResponse(new Uint8Array(answer.bytes), { headers: { ...headers, "content-type": "image/webp" } });
  } catch (error) {
    return privateResponse(errorResponse(error));
  }
}
