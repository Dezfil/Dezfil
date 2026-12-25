import { NextResponse } from "next/server";
import { ApiError } from "@/lib/api/errors";
import { authFailure, requireRequestAuth } from "@/lib/auth/http";
import { smallPicture } from "@/lib/pictures/small-picture";
import { templatePicture } from "@/lib/templates/catalogue";
import { TEMPLATE_THEMES, type TemplateTheme } from "@/lib/templates/format";

/** A template card's map picture, in the theme named (light when none is):
 * the PNG the template carries, or with a width named the small size that
 * fits. A version's picture never changes, so an address that names the
 * version the card takes now is kept for good; any other is asked for
 * again, and so is the PNG standing in for a size that was not ready. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    requireRequestAuth(request);
    const { id } = await params;
    const query = new URL(request.url).searchParams;
    const theme = query.get("theme") ?? "light";
    if (!(TEMPLATE_THEMES as readonly string[]).includes(theme)) {
      throw new ApiError("invalid_request", 'The theme must be "light" or "dark".', 400);
    }
    const width = query.get("width");
    if (width !== null && !/^[1-9][0-9]{0,8}$/.test(width)) {
      throw new ApiError("invalid_request", "The width must be a positive whole number of pixels.", 400);
    }
    const picture = await templatePicture(id, theme as TemplateTheme);
    if (!picture) throw new ApiError("not_found", "This template has no picture to show.", 404);
    const sized = width === null ? null : await smallPicture(picture.bytes, Number(width));
    const lasting = query.get("v") === String(picture.version) && (width === null || sized !== null);
    return new NextResponse(new Uint8Array(sized ?? picture.bytes), {
      headers: {
        "content-type": sized ? "image/webp" : "image/png",
        "cache-control": lasting ? "private, max-age=31536000, immutable" : "private, no-cache",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) { return authFailure(error); }
}
