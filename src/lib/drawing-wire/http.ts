import { promisify } from "node:util";
import { brotliDecompress } from "node:zlib";
import { DRAWING_TYPE } from "./format";

const unpack = promisify(brotliDecompress);

/** Whether whoever asks reads the compact form, as the app's own pages do. */
export function takesDrawing(request: Request): boolean {
  return (request.headers.get("accept") ?? "").split(",").some((type) => type.split(";")[0].trim().toLowerCase() === DRAWING_TYPE);
}

/** Browsers take Brotli over HTTPS and, most of them, from this machine. */
function takesBrotli(request: Request): boolean {
  return (request.headers.get("accept-encoding") ?? "").split(",").some((coding) => {
    const [name, ...parameters] = coding.split(";").map((part) => part.trim().toLowerCase());
    return name === "br" && !parameters.some((parameter) => /^q=0(?:\.0*)?$/.test(parameter));
  });
}

/** A drawing kept under Brotli as the answer to this request: as it is, or
 * unpacked for a browser that does not take it so. */
export async function drawingResponse(request: Request, packed: Buffer<ArrayBuffer>, headers: Record<string, string>): Promise<Response> {
  const asIs = takesBrotli(request);
  return new Response(asIs ? packed : await unpack(packed) as Buffer<ArrayBuffer>, {
    headers: { "content-type": DRAWING_TYPE, ...(asIs ? { "content-encoding": "br" } : {}), ...headers },
  });
}
