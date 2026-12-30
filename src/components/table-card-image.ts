import type { TablePictureTheme, TablePictureWidth } from "@/lib/table-pictures/shape";

/** What the server says of a table's small picture: the picture, that it is
 * the one the card has, that it is being made and is worth asking for again,
 * that there is none, or that this person has no such table. */
export type TableCardImage =
  | { state: "picture"; picture: Blob; tag: string | null }
  | { state: "same" } | { state: "making" } | { state: "none" } | { state: "gone" };

export const tableCardImageAddress = (tableId: string, theme: TablePictureTheme, width: TablePictureWidth): string =>
  `/api/tables/${encodeURIComponent(tableId)}/picture?theme=${theme}&width=${width}`;

/** The answers that say that the table is not there or not theirs. */
const GONE = [401, 403, 404];

/** One ask for a table's picture, by a card that shows the one with this tag.
 * The browser may keep what it is sent, but asks the server with it each time
 * whether this person may still see it, and drops it when they may not. Any
 * other failure throws, and the card keeps what it shows. */
export async function readTableCardImage(address: string, signal: AbortSignal, shown: string | null): Promise<TableCardImage> {
  const response = await fetch(address, { signal });
  if (GONE.includes(response.status)) return { state: "gone" };
  if (!response.ok) throw new Error(`The picture answered ${response.status}.`);
  if (!response.headers.get("content-type")?.startsWith("image/")) return (await response.json()) as { state: "making" } | { state: "none" };
  const tag = response.headers.get("etag");
  return tag !== null && tag === shown ? { state: "same" } : { state: "picture", picture: await response.blob(), tag };
}
