/**
 * Next.js startup hook: fail fast at boot when the data directory is unusable
 * instead of failing on the first upload. A start that fails ends the
 * process. The framework does that by itself for its development server, and
 * shows the place in the source.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try { await start(); }
    catch (error) {
      if (process.env.NODE_ENV !== "production") throw error;
      const { endFailedStart } = await import("@/lib/system/failed-start");
      endFailedStart(error);
    }
  }
}

async function start() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { externalSignIn, doorGenerationReset } = await import("@/lib/auth/external-sign-in/config");
    doorGenerationReset();
    externalSignIn();
    const { sessionCookieName } = await import("@/lib/auth/session-cookie");
    sessionCookieName();
    const { startStorageReserve, startWithReserve } = await import("@/lib/system/storage-reserve");
    // Whatever a start writes belongs in here, so that it has room on a full
    // disk. It is run again when a step finds none.
    await startWithReserve(async () => {
      const { ensureDataDir } = await import("@/lib/data-dir");
      const { dataDir } = await import("@/lib/config");
      await ensureDataDir(dataDir());
      // What a stopped process left half written goes first, before a folder is
      // made or the store is opened: it may be what fills the disk. Tile exports,
      // partial uploads and downloads, and a trusted engine's spill, up to four
      // times its memory budget: no engine runs yet, so the whole directory goes.
      const { rm } = await import("node:fs/promises");
      const path = await import("node:path");
      const { tileScratchDir } = await import("@/lib/tiles/paths");
      const { cleanIngestScratch, ingestScratchDir } = await import("@/lib/ingest/scratch");
      for (const left of [tileScratchDir(), ingestScratchDir(), path.join(dataDir(), "engine-spill")]) await rm(left, { recursive: true, force: true });
      await startStorageReserve();
      const { metadataDb, openedMetadataDb } = await import("@/lib/metadata/db");
      const store = metadataDb();
      const { rewriteOnce, startEmptyingLog } = await import("@/lib/metadata/forget-deleted");
      rewriteOnce(store);
      startEmptyingLog(openedMetadataDb);
      const { initializeExternalOwner } = await import("@/lib/auth/external-sign-in/owner");
      initializeExternalOwner();
      const { initializeAuthGenerations } = await import("@/lib/auth/generations");
      initializeAuthGenerations();
      const { discoverAccountDeletions } = await import("@/lib/auth/account-deletion-journal");
      discoverAccountDeletions();
      const { maintainCredentials } = await import("@/lib/auth/credential-maintenance");
      maintainCredentials();
      // A crashed process can leave tile exports behind; sweep them. Served
      // archives without a tile record are never authoritative and would
      // otherwise keep serving deleted data — they go too.
      const { cleanTileScratch, sweepTileArchives } =
        await import("@/lib/tiles/build");
      await cleanTileScratch();
      await sweepTileArchives();
      // Same for partial uploads and downloads in the ingest scratch. The
      // durable Overpass cache is deliberately not touched.
      await cleanIngestScratch();
      const { cleanAbandonedDeletionCandidates } = await import("@/lib/auth/account-deletion-candidate-recovery");
      await cleanAbandonedDeletionCandidates();
      // Artifact files no registered table references — stranded by a crash
      // or an abandoned retirement — are permanent without this.
      const { sweepTableArtifacts } = await import("@/lib/ingest/sweep");
      await sweepTableArtifacts();
      // A picture of a table is live only while the table has the file it was
      // drawn from.
      const { sweepTablePictures } = await import("@/lib/table-pictures/store");
      await sweepTablePictures();
      // A profile picture file is live only while its account's row names its
      // version; a replaced one whose removal failed, a partial write and a
      // file whose commit never happened go here.
      const { sweepProfilePictures } = await import("@/lib/profile-pictures/store");
      await sweepProfilePictures();
      // The run lane is in-process, so a stopped process leaves job rows still
      // claiming to be queued or running with nothing behind them. They are
      // settled here, before anything can read them; none is re-executed. A
      // cascade's drive loop is in-process too, and unlike a job nothing else
      // would ever settle it — so it is settled `interrupted` here, after the job
      // sweep, and nothing is resumed.
      const { recoverInterruptedRuns, recoverInterruptedCascades } =
        await import("@/lib/operations/recover");
      recoverInterruptedRuns();
      recoverInterruptedCascades();
      const { startPictures } = await import("@/lib/pictures/start");
      startPictures();
      // Behind the start, which waits for none of it.
      const { prepareCardPictures } = await import("@/lib/templates/catalogue");
      void prepareCardPictures();
    });
    const { publicAccessPaused } = await import("@/lib/auth/public-pause");
    if (publicAccessPaused()) {
      console.warn("[access] Public access is paused by DEZFIL_PAUSE_PUBLIC_ACCESS. A start without that variable lifts the pause.");
    }
    const { unusableLinks } = await import("@/lib/operator-links");
    for (const name of unusableLinks()) {
      console.warn(`[links] ${name} is not an https address without a user name or password, so no link to it is shown.`);
    }
  }
}
