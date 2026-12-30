import type { TablePictureTheme, TablePictureWidth } from "@/lib/table-pictures/shape";

/** What the server says of a table's small picture: the picture, that it is
 * being made and is worth asking for again, or that there is none. */
export type TableCardImage = { state: "picture"; picture: Blob } | { state: "making" } | { state: "none" };

export const tableCardImageAddress = (tableId: string, theme: TablePictureTheme, width: TablePictureWidth): string =>
  `/api/tables/${encodeURIComponent(tableId)}/picture?theme=${theme}&width=${width}`;

/** One ask for a table's picture. The browser may keep what it is sent, but
 * the server is asked each time whether this person may still see it. A
 * refusal throws, and the card keeps what it shows. */
export async function readTableCardImage(address: string, signal: AbortSignal): Promise<TableCardImage> {
  const response = await fetch(address, { signal });
  if (!response.ok) throw new Error(`The picture answered ${response.status}.`);
  if (response.headers.get("content-type")?.startsWith("image/")) return { state: "picture", picture: await response.blob() };
  return (await response.json()) as { state: "making" } | { state: "none" };
}
