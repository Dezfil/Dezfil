/**
 * A table's small picture: one frame, drawn at the size of a table page's own
 * map and kept as small as a card on the Data page shows it, which is up to
 * 360 pixels wide in most windows, for a plain and for a dense screen. Pure:
 * the card and the server both read it.
 */
export const TABLE_PICTURE_FRAME = { width: 720, height: 290 } as const;
export const TABLE_PICTURE_WIDTHS = [360, 720] as const;
export const TABLE_PICTURE_THEMES = ["light", "dark"] as const;
export type TablePictureTheme = (typeof TABLE_PICTURE_THEMES)[number];
export type TablePictureWidth = (typeof TABLE_PICTURE_WIDTHS)[number];

export const isTablePictureTheme = (value: unknown): value is TablePictureTheme =>
  TABLE_PICTURE_THEMES.some((theme) => theme === value);

export function tablePictureHeight(width: number): number {
  return Math.round((width * TABLE_PICTURE_FRAME.height) / TABLE_PICTURE_FRAME.width);
}

/** How large a point is drawn, in the frame's pixels. A card shows the frame at
 * about a third of its size, where the few points of a small table would be
 * hard to find; many are drawn as on the table's page, or they would run
 * into one another. */
export function tablePicturePointRadius(shapes: number): number {
  return shapes <= 20 ? 9 : shapes <= 200 ? 6 : 3.5;
}

/** The kept width that fills this many of a screen's own pixels, or the widest. */
export function tablePictureWidth(pixels: number): TablePictureWidth {
  return TABLE_PICTURE_WIDTHS.find((width) => width >= pixels) ?? TABLE_PICTURE_WIDTHS[TABLE_PICTURE_WIDTHS.length - 1];
}

/** The name of a kept picture says all it was drawn from: the table and its
 * file, which is a new one after every change of the data, the theme, and the
 * ground and recipe it was drawn by. */
export function tablePictureName(table: { id: string; file: string }, theme: TablePictureTheme, ground: string, width: number): string {
  return [table.id, tableFileKey(table.file), theme, ground, width, "webp"].join(".");
}

const TABLE_FILE = ".parquet";
/** A table's file by its name alone, without its ending. */
export function tableFileKey(file: string): string {
  const name = file.slice(file.lastIndexOf("/") + 1);
  return name.endsWith(TABLE_FILE) ? name.slice(0, -TABLE_FILE.length) : name;
}

/** The table and the name of the table's file that a kept picture is of, and
 * its width, or null for any other file. */
export function picturedTable(name: string): { id: string; file: string; width: number } | null {
  const parts = name.split(".");
  return parts.length === 6 && parts[5] === "webp" ? { id: parts[0], file: parts[1] + TABLE_FILE, width: Number(parts[4]) } : null;
}
