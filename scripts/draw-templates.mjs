import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { templateSource } from "./template-source.mjs";

/**
 * Draws the shipped templates' layers ahead of time, for a server built from
 * this folder: `npm run templates:draw`, after `npm run build`. The server
 * answers with the drawings in template-drawings/ for as long as it is this
 * build, and draws the layers itself where there are none. The container
 * image is built with them.
 */
async function main() {
  const scratch = await mkdtemp(path.join(os.tmpdir(), "dezfil-draw-templates-"));
  // The drawing has an instance of its own and never opens anybody's data.
  process.env.DEZFIL_DATA_DIR = path.join(scratch, "data");
  // A build may share its processors with others, and nobody waits for it.
  process.env.DEZFIL_QUERY_TIMEOUT_S = "300";
  const loader = templateSource();
  let closeStore, closeEngine;
  try {
    ({ closeMetadataDb: closeStore } = await import("../src/lib/metadata/db.ts"));
    ({ purgeQueryStores: closeEngine } = await import("../src/lib/query/retained.ts"));
    const { metadataDb } = await import("../src/lib/metadata/db.ts");
    const { insertAccount } = await import("../src/lib/metadata/accounts.ts");
    const { issueSession, authenticateSession } = await import("../src/lib/auth/credentials.ts");
    const { accountScope } = await import("../src/lib/auth/scope.ts");
    const { readyDrawingsDir, serverBuild } = await import("../src/lib/templates/ready-drawings.ts");
    const { drawReadyDrawings } = await import("../src/lib/templates/draw-ready.ts");
    const build = serverBuild();
    if (!build) throw new Error("There is no build here yet. Run npm run build first.");
    const db = metadataDb();
    const account = insertAccount({ id: "template-builder", name: "Template builder", email: "templates@example.invalid",
      passwordHash: null, status: "active", isAdmin: false, now: new Date().toISOString() }, db);
    const scope = accountScope(authenticateSession(issueSession(account, db, Date.now()).secret, db), db);
    const kilobytes = (bytes) => `${Math.ceil(bytes / 1024).toLocaleString("en")} KB`;
    const { drawings } = await drawReadyDrawings(scope, readyDrawingsDir(), build, ({ template, layer, bytes, packed, why }) =>
      console.log(`${template}: ${layer}: ${why ? `none. ${why}` : `${kilobytes(bytes)} as JSON, ${kilobytes(packed)} drawn`}`));
    console.log(`${drawings.length} drawings in ${readyDrawingsDir()}`);
  } finally {
    await closeEngine?.();
    closeStore?.();
    loader.deregister();
    await rm(scratch, { recursive: true, force: true });
  }
}

// The command has no work after cleanup. Flush both streams before ending.
const finish = (code) => process.stdout.write("", () => process.stderr.write("", () => process.exit(code)));
main().then(() => finish(0), (error) => { console.error(error.message); finish(1); });
