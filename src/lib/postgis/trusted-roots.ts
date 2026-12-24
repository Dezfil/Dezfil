import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { getCACertificates } from "node:tls";
import { dataDir } from "@/lib/config";
import { rethrowStorageFailure } from "@/lib/system/storage-errors";

/**
 * The certificate authorities a checked connection trusts, as the file libpq
 * reads: the ones this server trusts for its own HTTPS requests, so the
 * public authorities, and any `NODE_EXTRA_CA_CERTS` adds. libpq's own idea of
 * the system's authorities is a path fixed when the engine's extension was
 * built, which need not exist here.
 *
 * The file is named by its content and compared before each use: it is
 * written once, and again when it is missing or not what it should be.
 */
export async function trustedRootsFile(): Promise<string> {
  const roots = `${getCACertificates("default").join("\n")}\n`;
  const dir = path.resolve(dataDir(), "tmp");
  const file = path.join(dir, `trusted-roots-${createHash("sha256").update(roots).digest("hex").slice(0, 16)}.pem`);
  if (await readFile(file, "utf8").catch(() => null) === roots) return file;
  const staged = `${file}.${randomUUID()}`;
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(staged, roots, { mode: 0o600 });
    await rename(staged, file);
  } catch (error) {
    await rm(staged, { force: true }).catch(() => {});
    rethrowStorageFailure(error);
    throw error;
  }
  return file;
}
