import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import { ApiError } from "@/lib/api/errors";
import { readStorageState, STORAGE_MB, storageMessage, type StorageState } from "./storage-state";

const BACKGROUND_WRITE = /^IO Error: Async write failed for range \[offset=\d+, size=\d+\]: (\{[\s\S]*\})\s*$/;

/** DuckDB 2 writes files in the background and hands a refused write on as JSON
 * inside a sentence of its own. This is the sentence the file system caused. */
function ioSentence(message: string): string {
  const wrapped = BACKGROUND_WRITE.exec(message);
  if (!wrapped) return message;
  try {
    const { exception_type: type, exception_message: text } = JSON.parse(wrapped[1]) as Record<string, unknown>;
    return type === "IO" && typeof text === "string" ? `IO Error: ${text}` : message;
  } catch { return message; }
}

function engineIoFailure(error: unknown, reason: RegExp): boolean {
  const message = (error as { message?: unknown } | null)?.message;
  if (typeof message !== "string") return false;
  const sentence = ioSentence(message);
  return /^(?:IO|I\/O) Error:/i.test(sentence) &&
    /(?:write|writing|create|creating|open)/i.test(sentence) && reason.test(sentence);
}

function nothingFree(read: () => StorageState): boolean {
  try { return read().free < STORAGE_MB; } catch { return false; }
}

export function isStorageExhausted(error: unknown, read: () => StorageState = readStorageState): boolean {
  if (!error || typeof error !== "object") return false;
  const { code } = error as { code?: unknown };
  if (code === "ENOSPC" || code === "SQLITE_FULL" || code === "storage_exhausted") return true;
  // SQLite answers SQLITE_FULL where a full disk refuses a write, but not for
  // the store's shared memory file: that is an I/O error, as on a broken disk.
  if (code === "SQLITE_IOERR_SHMSIZE") return nothingFree(read);
  // DuckDB's native binding supplies text, not errno. Require an I/O write
  // failure ending in the operating system's reason, outside quoted paths.
  return engineIoFailure(error, /: No space left on device\s*$/i);
}

export function storageExhausted(): ApiError {
  return new ApiError("storage_exhausted", storageMessage(), 507);
}

/** Invoke before source/format wrappers, after their cleanup. Filesystem
 * failures are server errors, never evidence that the user's file is bad. */
export function storageFailure(error: unknown): ApiError | null {
  if (isStorageExhausted(error)) return storageExhausted();
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (code === "EACCES" || code === "EPERM" || code === "EROFS" || code === "EIO" ||
    engineIoFailure(error, /: (?:Permission denied|Operation not permitted|Read-only file system|Input\/output error)\s*$/i)) {
    return new ApiError("internal", ERROR_CATALOGUE.internal, 500);
  }
  return null;
}

export function rethrowStorageFailure(error: unknown): void {
  const failure = storageFailure(error);
  if (failure) throw failure;
}
