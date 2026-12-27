import { NextResponse } from "next/server";

/**
 * An answer whose JSON is written already, for sending it to many at once.
 * Given the bytes as they are, a Response keeps a copy of its own until its
 * reader has taken the last of them. Given as a stream they are passed on by
 * reference, so a thousand slow readers of a large map hold one text between
 * them.
 */
export function sharedJson(json: Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}): NextResponse {
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) { controller.enqueue(json); controller.close(); },
  });
  return new NextResponse(body, { headers: { "content-type": "application/json", ...headers } });
}
