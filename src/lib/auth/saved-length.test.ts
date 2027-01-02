import { createServer, get, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { brotliCompressSync, brotliDecompressSync } from "node:zlib";
// @ts-expect-error The framework's own copy comes without declarations.
import compression from "next/dist/compiled/compression";
import { afterAll, beforeAll, expect, it } from "vitest";
import { savedLength } from "@/lib/export/saved-length";
import { CODING_HEADER, installIngress, LENGTH_HEADER } from "./ingress.mjs";

/**
 * A download arrives with its length. The framework takes a route's own
 * content-length off, so the server puts the stated one on as the answer goes
 * out, after the framework's compression has decided what it does. So it is
 * with the coding of an answer that a route sends packed.
 */
const FILE = "name,depth\n".repeat(4000);
const ANSWERS: Record<string, Record<string, string>> = {
  "/saved": { "content-type": "text/csv; charset=utf-8", "cache-control": "private, no-store, no-transform", ...savedLength(FILE.length) },
  "/compressed": { "content-type": "text/csv; charset=utf-8", "cache-control": "private, no-store", ...savedLength(FILE.length) },
  "/unstated": { "content-type": "application/octet-stream" },
  "/packed": { "content-type": "application/octet-stream", "content-encoding": "br", [CODING_HEADER]: "br" },
};
/** What the framework takes off a route's answer. */
const TAKEN_OFF = ["content-length", "content-encoding"];
const server = createServer((request, response) => {
  compression()(request, response, () => {});
  for (const [name, value] of Object.entries(ANSWERS[request.url!])) if (!TAKEN_OFF.includes(name)) response.setHeader(name, value);
  response.flushHeaders();
  const body = request.url === "/packed" ? brotliCompressSync(FILE) : Buffer.from(FILE);
  response.write(body.subarray(0, 20));
  response.end(body.subarray(20));
});
beforeAll(async () => {
  installIngress();
  await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
});
afterAll(() => new Promise<void>((resolve) => { server.close(() => resolve()); }));

const read = (path: string) => new Promise<{ headers: IncomingMessage["headers"]; body: Buffer }>((resolve, reject) => {
  get({ port: (server.address() as AddressInfo).port, path, headers: { "accept-encoding": "gzip" } }, (response) => {
    const parts: Buffer[] = [];
    response.on("data", (part: Buffer) => parts.push(part)).on("end", () => resolve({ headers: response.headers, body: Buffer.concat(parts) }));
  }).on("error", reject);
});

it("sends a saved file whole and with its length", async () => {
  const { headers, body } = await read("/saved");
  expect(headers["content-length"]).toBe(String(FILE.length));
  expect(headers["content-encoding"]).toBeUndefined();
  expect(headers).not.toHaveProperty(LENGTH_HEADER);
  expect(body.toString()).toBe(FILE);
});

it("states no length for an answer that was compressed on the way", async () => {
  const { headers, body } = await read("/compressed");
  expect(headers["content-encoding"]).toBe("gzip");
  expect(headers["content-length"]).toBeUndefined();
  expect(headers).not.toHaveProperty(LENGTH_HEADER);
  expect(body.length).toBeLessThan(FILE.length);
});

it("leaves an answer that states none as it is", async () => {
  const { headers, body } = await read("/unstated");
  expect(headers["content-length"]).toBeUndefined();
  expect(body.toString()).toBe(FILE);
});

it("says how an answer is packed that its route packed", async () => {
  const { headers, body } = await read("/packed");
  expect(headers["content-encoding"]).toBe("br");
  expect(headers).not.toHaveProperty(CODING_HEADER);
  expect(brotliDecompressSync(body).toString()).toBe(FILE);
});
