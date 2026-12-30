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
 * may keep what it was sent, but asks again before it shows it. It is asked
 * a second time once the picture is read, and the answer given in the same
 * turn, since the person may have lost the table meanwhile, or the table its
 * data. A picture nobody has made yet is made while somebody asks for it, and
 * the answer says so; asking again brings it. */
export async function GET(request: Request, { params }: Params) {
  try {
    const { name } = await params, reached = () => addressDataset(requireRequestScope(request), name);
    const { table: asked } = reached(), { theme, width } = wantOf(request), pictures = tablePictures();
    const bytes = await pictures.kept(asked, theme, tablePictureWidth(width));
    const { table, ownerId } = reached(), changed = table.id !== asked.id || table.file !== asked.file;
    if (changed || !bytes) {
      const state = changed ? "making" : pictures.want(table, ownerId, theme);
      return privateResponse(NextResponse.json({ state }, { status: state === "making" ? 202 : 200 }));
    }
    const etag = `"${createHash("sha256").update(bytes).digest("base64url")}"`;
    const headers = { etag, "cache-control": "private, no-cache", vary: "Cookie" };
    const held = request.headers.get("if-none-match")?.split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag);
    if (held) return new NextResponse(null, { status: 304, headers });
    return new NextResponse(new Uint8Array(bytes), { headers: { ...headers, "content-type": "image/webp" } });
  } catch (error) {
    return privateResponse(errorResponse(error));
  }
}
