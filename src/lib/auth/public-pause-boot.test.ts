import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { expect, it, vi } from "vitest";
import * as metadata from "@/lib/metadata/db";
import { register } from "@/instrumentation";

it.each([["1", 1], ["off", 0], [undefined, 0]])("the startup hook says once that public access is paused and how to lift it (%s)", async (raw, times) => {
  const directory = mkdtempSync(path.join(process.env.DEZFIL_DATA_DIR!, "public-pause-boot-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory); vi.stubEnv("NEXT_RUNTIME", "nodejs"); vi.stubEnv("DEZFIL_PAUSE_PUBLIC_ACCESS", raw);
  const db = metadata.open(path.join(directory, "metadata.sqlite"));
  vi.spyOn(metadata, "metadataDb").mockReturnValue(db);
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await register();
    const lines = log.mock.calls.map(([line]) => String(line)).filter(line => /public access/i.test(line));
    expect(lines).toEqual(Array(times).fill("[access] Public access is paused by DEZFIL_PAUSE_PUBLIC_ACCESS. A start without that variable lifts the pause."));
  } finally { vi.restoreAllMocks(); vi.unstubAllEnvs(); db.close(); rmSync(directory, { recursive: true, force: true }); }
});
