import { NextResponse } from "next/server";
import { ApiError } from "@/lib/api/errors";
import { authFailure, requireRequestAuth } from "@/lib/auth/http";
import { templatePicture } from "@/lib/templates/catalogue";
import { TEMPLATE_THEMES, type TemplateTheme } from "@/lib/templates/format";

/** A template card's map picture, in the theme named (light when none is).
 * A version's picture never changes, so an address that names the version
 * the card takes now is kept for good; any other is asked for again. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    requireRequestAuth(request);
    const { id } = await params;
    const query = new URL(request.url).searchParams;
    const theme = query.get("theme") ?? "light";
    if (!(TEMPLATE_THEMES as readonly string[]).includes(theme)) {
      throw new ApiError("invalid_request", 'The theme must be "light" or "dark".', 400);
    }
    const picture = await templatePicture(id, theme as TemplateTheme);
    if (!picture) throw new ApiError("not_found", "This template has no picture to show.", 404);
    return new NextResponse(new Uint8Array(picture.bytes), {
      headers: { "content-type": "image/png", "cache-control": query.get("v") === String(picture.version) ? "private, max-age=31536000, immutable" : "private, no-cache", "x-content-type-options": "nosniff" },
    });
  } catch (error) { return authFailure(error); }
}
