import { createHash } from "node:crypto";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import { requireRequestScope } from "@/lib/auth/scope-http";
import { privateResponse } from "@/lib/auth/http";
import { NextResponse } from "next/server";
import { ApiError, errorResponse } from "@/lib/api/errors";
import { requireMap, requireMapFor } from "@/lib/map-service";
import {
  isThumbnailTheme,
  readPicture,
  type PictureWant,
  type ThumbnailTheme,
} from "@/lib/map-thumbnails";
import { isPictureShape } from "@/lib/pictures/shapes";

type Params = { params: Promise<{ id: string }> };

/** The optional theme a request names; absent means none. */
function themeOf(request: Request): ThumbnailTheme | null {
  const theme = new URL(request.url).searchParams.get("theme");
  if (theme === null) return null;
  if (!isThumbnailTheme(theme)) {
    throw new ApiError(
      "invalid_request",
      'The theme must be "light" or "dark".',
      400,
    );
  }
  return theme;
}

/** The optional shape and width a request names; absent means none. */
function wantOf(request: Request): PictureWant {
  const query = new URL(request.url).searchParams;
  const shape = query.get("shape"), width = query.get("width");
  if (shape !== null && !isPictureShape(shape)) {
    throw new ApiError("invalid_request", 'The shape must be "card" or "wide".', 400);
  }
  if (width !== null && !/^[1-9][0-9]{0,8}$/.test(width)) {
    throw new ApiError("invalid_request", "The width must be a positive whole number of pixels.", 400);
  }
  return { ...(shape !== null ? { shape } : {}), ...(width !== null ? { width: Number(width) } : {}) };
}

/** Whether the browser already holds these bytes, by any tag it names. */
function holds(request: Request, tag: string): boolean {
  const named = request.headers.get("if-none-match");
  if (named === null) return false;
  return named.split(",").some((item) => {
    const value = item.trim();
    return value === "*" || value.replace(/^W\//, "") === tag;
  });
}

/**
 * How a browser may keep an answer. An address naming the picture's version
 * (the listing's, new with every picture) is drawn at once from the copy the
 * browser holds and checked behind the drawing; any other is checked first.
 *
 * Nothing new is sent without the serving check either way. What a kept copy
 * can show, for up to thirty days after its last check, is a picture this
 * same sign-in was already sent, once more, on the device that holds it: the
 * person has seen it and could have saved it, the listing, which is always
 * asked, still decides which maps have a card at all, and the refusal that
 * the check behind it answers removes the copy. The copy belongs to the
 * cookie it was sent under, so after a sign-out or for another account on
 * the same browser the check comes first.
 */
function keeping(request: Request): Record<string, string> {
  const versioned = new URL(request.url).searchParams.has("v");
  return { "cache-control": versioned ? `private, max-age=0, stale-while-revalidate=${30 * 24 * 60 * 60}` : "private, no-cache", vary: "Cookie" };
}

/** The map's latest picture; 404 while none exists. With a theme, that
 * theme's image, falling back to whatever the map has; with a shape or a
 * width, the kept size that fits; of a picture that keeps none, such as a
 * template's copy starts with, a small size made of it for a width, else
 * its PNG.
 * Everyone who reaches the map is served an image whose recorded datasets
 * they can all reach now (an unattributed image: the owner alone);
 * anyone else gets the same 404, the card's placeholder. The browser may
 * keep an answer but asks again on every use (`keeping` says when it draws
 * before it asks), so the same check decides what is sent each time, and an
 * unchanged picture is answered without its bytes. */
export async function GET(request: Request, { params }: Params) {
  try {
    const scope = requireRequestScope(request);
    const { id } = await params;
    const theme = themeOf(request);
    const want = wantOf(request);
    requireMap(scope, id);
    const picture = await readPicture(scope, id, theme, want);
    if (!picture) {
      throw new ApiError("not_found", "This map has no snapshot yet.", 404);
    }
    const tag = `"${createHash("sha256").update(picture.bytes).digest("base64url")}"`;
    const headers = { etag: tag, ...keeping(request) };
    if (holds(request, tag)) return new NextResponse(null, { status: 304, headers });
    return new NextResponse(new Uint8Array(picture.bytes), {
      headers: { ...headers, "content-type": picture.type },
    });
  } catch (error) {
    return privateResponse(errorResponse(error));
  }
}

/** Compatibility refusal. Browser pixels never enter the picture store. */
export async function PUT(request: Request, { params }: Params) {
  try {
    const scope = requireRequestScope(request), { id } = await params;
    requireMapFor(scope, id, "capture");
    throw new ApiError("picture_upload_retired", ERROR_CATALOGUE.picture_upload_retired, 410);
  } catch (error) { return errorResponse(error); }
}
