import { afterEach, expect, it, vi } from "vitest";
import { errorResponse } from "@/lib/api/errors";
import { authFailure } from "@/lib/auth/http";
import { isStorageExhausted, rethrowStorageFailure } from "./storage-errors";
import { trustedEngineError } from "@/lib/trusted-connection";

/** A write that DuckDB 2 made in the background, in its own words. */
const inBackground = (text: string, type = "IO") =>
  `IO Error: Async write failed for range [offset=49156104, size=24578047]: ${JSON.stringify({ exception_type: type, exception_message: text, errno: "28" })}`;

afterEach(() => vi.restoreAllMocks());
it.each([
  Object.assign(new Error("write failed"), { code: "ENOSPC" }),
  Object.assign(new Error("database or disk is full"), { code: "SQLITE_FULL" }),
  new Error('IO Error: Could not write file "private/path": No space left on device'),
  new Error(inBackground('Could not write file "private/path": No space left on device')),
])("names a refused destination write through both funnels: %s", async error => {
  for (const funnel of [errorResponse, authFailure]) {
    const answer = funnel(error);
    expect(answer.status).toBe(507);
    expect((await answer.json()).error).toMatchObject({ code: "storage_exhausted" });
  }
});

it("tells a full disk from a broken one where the store's shared memory file cannot grow", () => {
  const state = (free: number) => () => ({ full: true, free, total: 1e9, threshold: 0 });
  const failure = (code: string) => Object.assign(new Error("disk I/O error"), { code });
  expect(isStorageExhausted(failure("SQLITE_IOERR_SHMSIZE"), state(0))).toBe(true);
  expect(isStorageExhausted(failure("SQLITE_IOERR_SHMSIZE"), state(1024 * 1024))).toBe(false);
  expect(isStorageExhausted(failure("SQLITE_IOERR_SHMSIZE"), () => { throw new Error("statfs"); })).toBe(false);
  // SQLite itself keeps a full disk out of its other write error.
  expect(isStorageExhausted(failure("SQLITE_IOERR_WRITE"), state(0))).toBe(false);
});

it.each(["Permission denied", "Operation not permitted", "Read-only file system", "Input/output error"])("maps native %s to internal before format wrappers", reason => {
  for (const message of [
    `IO Error: Cannot open file "destination": ${reason}`,
    inBackground(`Could not write file "destination": ${reason}`),
  ]) {
    const error = new Error(message);
    expect(() => rethrowStorageFailure(error)).toThrow(expect.objectContaining({ code: "internal", status: 500 }));
    expect(trustedEngineError(error)).toMatchObject({ code: "internal", status: 500 });
  }
});

it.each(["Permission denied", "Operation not permitted", "Read-only file system", "Input/output error"])("ignores %s in filenames and data", reason => {
  for (const message of [
    `IO Error: Could not open file "${reason}.shp": No such file or directory`,
    `Invalid CSV: ${reason}`,
  ]) {
    const error = new Error(message);
    expect(() => rethrowStorageFailure(error)).not.toThrow();
    expect(trustedEngineError(error)).toBe(error);
  }
});
it.each(["EACCES", "EROFS", "EIO"])("keeps %s internal", async code => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  for (const funnel of [errorResponse, authFailure]) {
    const answer = funnel(Object.assign(new Error("private/path"), { code }));
    expect(answer.status).toBe(500);
    expect(await answer.text()).not.toContain("private/path");
  }
});
it("does not classify arbitrary source text as a destination write", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(errorResponse(new Error("Invalid CSV: no space left on device")).status).toBe(500);
});

it.each([
  'IO Error: Could not open file "no space left on device.shp": No such file or directory',
  'IO Error: Could not open file "no space left on device.shp": not recognized as a supported file format.',
  'IO Error: Could not write file "data": Invalid data: no space left on device in row 1',
  inBackground('Could not write file "no space left on device.csv": File too large'),
  inBackground('Could not write file "data": No space left on device', "Conversion"),
  'IO Error: Async write failed for range [offset=1, size=2]: {"exception_type":"IO", broken}: No space left on device}',
  `Invalid Input Error: ${inBackground('Could not write file "data": No space left on device')}`,
])("does not classify file names or data as exhaustion: %s", message => {
  expect(isStorageExhausted(new Error(message))).toBe(false);
});
