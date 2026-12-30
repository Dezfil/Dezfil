import { ApiError } from "@/lib/api/errors";
import { limits } from "@/lib/limits";
import { settingRemedy } from "@/lib/settings/remedy";
import { bytesOnDisk } from "./disk-use";

/**
 * The bound on the disk one layer's preparation may take: everything it has
 * written and still holds, whichever program wrote it. It is looked at while
 * the programs write, and once more after each of them and before the
 * result is put in place, because a quick one can be done between two looks.
 */

const MB = 1024 * 1024;
/** How long after one look the next begins. */
const LOOK_MS = 500;

/** The preparation grew past the limit it was held to. */
export class TileBuildTooLarge extends ApiError {
  constructor(readonly limitBytes: number) {
    super("tile_build_too_large",
      `Preparing this layer takes more than ${Math.round(limitBytes / MB).toLocaleString("en-US")} MB of disk space. Show fewer rows or columns. ${settingRemedy("tileBuildMaxMb")}`,
      422);
  }
}

export interface SizeWatch {
  /** Names the program at work, whose open files count as well. */
  program(pid: number | undefined): void;
  /** Looks now, and throws where it is too much. */
  check(): Promise<void>;
  close(): void;
}

/** Watches `folder` until closed, and calls `stop` as soon as it takes more
 * than the limit in force at that moment. */
export function watchSize(folder: string, stop: (reason: TileBuildTooLarge) => void): SizeWatch {
  let pid: number | undefined, closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = async () => {
    const limit = limits.tileBuildMaxBytes;
    if (await bytesOnDisk(folder, pid) <= limit || closed) return;
    const reason = new TileBuildTooLarge(limit);
    stop(reason);
    throw reason;
  };
  const again = () => {
    if (closed) return;
    // A look that finds too much has stopped the work, and one that could
    // not see is made up for by the check at the end of the stage.
    timer = setTimeout(() => void look().catch(() => {}).finally(again), LOOK_MS);
    timer.unref();
  };
  again();
  return {
    program(next) { pid = next; },
    check: look,
    close() { closed = true; clearTimeout(timer); },
  };
}
