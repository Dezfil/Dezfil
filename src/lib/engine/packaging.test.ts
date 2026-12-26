import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import nextConfig from "../../../next.config";
import { ENGINE_REPO_PATHS, enginePresence } from "../../../scripts/check-image-inventory.mjs";

/** Every module of the app that the engine's process loads. */
function closure(file: string, found = new Set<string>()): Set<string> {
  if (found.has(file)) return found;
  found.add(file);
  for (const [, name] of readFileSync(file, "utf8").matchAll(/^(?:import|export)\s(?:[^'";]*\sfrom\s+)?["']([^"']+)["']/gm)) {
    if (name.startsWith(".")) closure(path.posix.join(path.posix.dirname(file), name), found);
    // The image carries the engine's packages whole; nothing else is beside it.
    else expect(name).toMatch(/^(?:node:|@duckdb\/)/);
  }
  return found;
}

it("the image, a standalone build and the check of the image name each module of the engine's process", () => {
  const files = [...closure("src/lib/engine/process.mjs")].sort();
  expect([...ENGINE_REPO_PATHS].sort()).toEqual(files);
  expect(nextConfig.outputFileTracingIncludes!["/*"]).toEqual(expect.arrayContaining(files.map((file) => `./${file}`)));
  const copied = [...readFileSync("Dockerfile", "utf8").split("AS runner")[1].matchAll(/^COPY --from=build --chown=node:node (.+) (\S+)$/gm)]
    .flatMap(([, from, to]) => from.split(" ").map((one) => [one, to.endsWith("/") ? path.posix.join(to, path.posix.basename(one)) : path.posix.join(to)]));
  for (const file of files) expect(copied).toContainEqual([`/app/${file}`, file]);
});

it("the check of the image names each one that is missing", () => {
  const complete = ENGINE_REPO_PATHS.map((file) => `f /app/${file}`);
  expect(enginePresence(complete)).toEqual([]);
  for (const missing of complete) expect(enginePresence(complete.filter((line) => line !== missing))).toEqual([`MISSING: ${missing.slice(2)}`]);
});
