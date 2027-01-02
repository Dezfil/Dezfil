import { promisify } from "node:util";
import { brotliDecompress, gzip } from "node:zlib";
import { CODING_HEADER } from "@/lib/auth/ingress.mjs";
import { DRAWING_TYPE } from "./format";

const unpack = promisify(brotliDecompress), zip = promisify(gzip);

/** Whether whoever asks reads the compact form, as the app's own pages do. */
export function takesDrawing(request: Request): boolean {
  return (request.headers.get("accept") ?? "").split(",").some((type) => type.split(";")[0].trim().toLowerCase() === DRAWING_TYPE);
}

/** Whether whoever asks takes an answer packed this way. */
function takesCoding(request: Request, coding: "br" | "gzip"): boolean {
  return (request.headers.get("accept-encoding") ?? "").split(",").some((taken) => {
    const [name, ...parameters] = taken.split(";").map((part) => part.trim().toLowerCase());
    return name === coding && !parameters.some((parameter) => /^q=0(?:\.0*)?$/.test(parameter));
  });
}

/** A drawing kept under Brotli as the answer to this request: as it is, or
 * packed again for a browser that does not take it so. Browsers take Brotli
 * over HTTPS and from this machine, and over plain HTTP only gzip. The coding
 * is stated twice: the framework takes the first off as it sends the answer,
 * and the server puts it on again from the second. */
export async function drawingResponse(request: Request, packed: Buffer<ArrayBuffer>, headers: Record<string, string>): Promise<Response> {
  const answer = (body: Uint8Array<ArrayBuffer>, coding?: string) =>
    new Response(body, { headers: { "content-type": DRAWING_TYPE, ...(coding ? { "content-encoding": coding, [CODING_HEADER]: coding } : {}), ...headers } });
  if (takesCoding(request, "br")) return answer(packed, "br");
  const plain = await unpack(packed) as Buffer<ArrayBuffer>;
  return takesCoding(request, "gzip") ? answer(await zip(plain) as Buffer<ArrayBuffer>, "gzip") : answer(plain);
}
