import { describe, it, expect, afterEach, vi } from "vitest";
import { mkdtemp, rm, chmod, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { ensureDataDir } from "./data-dir";

vi.mock("node:fs/promises", async (original) => { const real = await original<typeof import("node:fs/promises")>(); return { ...real, writeFile: vi.fn(real.writeFile) }; });

const cleanups: string[] = [];

afterEach(async () => {
  for (const dir of cleanups.splice(0)) {
    await chmod(dir, 0o755).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
});

async function tempRoot(): Promise<string> {
  const dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  cleanups.push(dir);
  return dir;
}

describe("ensureDataDir", () => {
  it("creates a missing directory, including parents", async () => {
    const root = await tempRoot();
    const target = path.join(root, "nested", "data");
    await ensureDataDir(target);
    await expect(readdir(target)).resolves.toEqual([]);
  });

  it("passes on an existing writable directory and leaves no probe behind", async () => {
    const root = await tempRoot();
    await ensureDataDir(root);
    await expect(readdir(root)).resolves.toEqual([]);
  });

  it("rejects a read-only directory with an actionable message", async () => {
    const root = await tempRoot();
    await chmod(root, 0o555);
    await expect(ensureDataDir(root)).rejects.toThrow(/not writable/);
  });

  it("passes on a full volume, whose file system may refuse even an empty file", async () => {
    vi.mocked(writeFile).mockRejectedValueOnce(Object.assign(new Error("ENOSPC: no space left on device, open"), { code: "ENOSPC" }));
    await expect(ensureDataDir(await tempRoot())).resolves.toBeUndefined();
  });
});
