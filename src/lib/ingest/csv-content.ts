import { createReadStream } from "node:fs";
import { ApiError } from "@/lib/api/errors";
import { unreadable } from "./engine-words";
import { RefusedFile } from "./json-system";
import { isWebPage } from "./web-page";

/** The reader synthesizes a column for empty input, and takes the lines of a
 * web page for rows. Check before either automatic recognition or a saved
 * geometry choice consumes the file, while preserving header-only tables and
 * their column names. */
export async function requireCsvContent(sourcePath: string): Promise<void> {
  try {
    if (await isWebPage(sourcePath)) throw new RefusedFile("it is a web page, with no rows and columns");
    for await (const chunk of createReadStream(sourcePath, { encoding: "utf8" })) {
      if (/\S/.test(chunk)) return;
    }
  } catch (error) {
    throw unreadable("csv", error);
  }
  throw new ApiError("malformed_file", "The file could not be read as csv: The CSV contains no header or data.", 422);
}
