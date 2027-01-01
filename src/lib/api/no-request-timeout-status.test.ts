import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildOpenApiDocument } from "./openapi";

/**
 * No answer of this server is a 408. A browser that reads one on a connection
 * it used before sends the same request again by itself, so work that was
 * stopped at its time limit would run once more, or many times.
 */
const ROOT = path.join(__dirname, "..", "..");
const sources = readdirSync(ROOT, { recursive: true, encoding: "utf8" })
  .filter((file) => /\.(ts|tsx|mjs)$/.test(file) && !/\.test\.tsx?$/.test(file));

/** Reads what the server behind a typed link answered, and answers nothing itself. */
const READS_OTHER_SERVERS = ["lib/net/unreached.ts"];

/** The code without its comments, which may name the status. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");

describe("the status of work that ran past its time", () => {
  it("is 408 in no source file but the one that reads other servers' answers", () => {
    expect(sources.length).toBeGreaterThan(500);
    expect(sources.filter((file) => /\b408\b/.test(code(readFileSync(path.join(ROOT, file), "utf8"))))).toEqual(READS_OTHER_SERVERS);
  });

  it("is 408 nowhere in the API description", () => {
    expect(JSON.stringify(buildOpenApiDocument()).match(/.{0,60}\b408\b.{0,30}/g) ?? []).toEqual([]);
  });
});
