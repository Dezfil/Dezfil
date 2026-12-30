import { createHash } from "node:crypto";
import { EvaluationCancelled } from "@/lib/api/errors";
import { admitResourceWork, inDetachedDeletionWork } from "@/lib/auth/account-deletion-work";
import { registerRetainedStore } from "@/lib/auth/account-deletion-admission";
import { tableOwnerWorkScope } from "@/lib/auth/scope";
import { previewBasemaps } from "@/lib/basemap-offer";
import { renderQueueState, renderTableImage } from "@/lib/export/render-image";
import type { RenderDriver } from "@/lib/export/render-driver";
import { limits } from "@/lib/limits";
import type { DataTable } from "@/lib/metadata/tables";
import { pictureRendererAvailable, pictureRendererFailed } from "@/lib/pictures/renderer";
import { activePictureService } from "@/lib/pictures/start";
import { drawingLine } from "@/lib/publish/drawing-line";
import { readStorageState } from "@/lib/system/storage-state";
import { storageWritersState, withStorageWrite } from "@/lib/system/storage-fence";
import { TABLE_PICTURE_RECIPE, tablePictureDefinition, tablePictureRequest, wholeTablePicture } from "./drawing";
import { issueTablePass, revokeTablePass, tablePicturePage, tableStands, type PicturedTable } from "./pass";
import { tableShapes } from "./sample";
import { TABLE_PICTURE_WIDTHS, tablePictureName, type TablePictureTheme, type TablePictureWidth } from "./shape";
import { keepTablePicture, readTablePicture } from "./store";

/** How long a picture is wanted after somebody last asked for it. Whoever has
 * the card in view asks again every few seconds; nothing is made for others. */
export const WANTED_MS = 15_000;
/** How often the service looks whether the next may be begun, while one is wanted. */
const LOOK_MS = 500;
/** What a picture that did not come out waits: the second attempt is made
 * soon, for what passes by itself, the third and later ones are not. */
const AGAIN_MS = [0, 10 * 60_000, 60 * 60_000];
/** What every picture waits after one did not come out. A basemap that does
 * not answer fails them all, each with a browser of its own. */
const PAUSE_MS = 30_000;
/** What is known of so many pictures that could not be made; the oldest leaves. */
const MOST_REMEMBERED = 5_000;

type Table = Pick<DataTable, "id" | "file" | "geometryColumn">;
interface Want { table: Table; ownerId: string; theme: TablePictureTheme; ground: string; askedAt: number }
/** What is known of a picture that could not be made: nothing is tried before
 * `again`, and never again for a table that has no shape to draw. */
interface Setback { failures: number; again: number }

export interface TablePicturesOptions {
  baseUrl: string;
  now?: () => number;
  available?: () => boolean;
  /** Whether a map's picture could be begun now. */
  mapsDue?: () => boolean;
  driver?: RenderDriver;
}

/**
 * Makes the small pictures of tables, for cards that are looked at and for
 * nobody else: a picture is wanted while a card asks for it, and forgotten
 * soon after. One is made at a time, in the order they were asked for, and
 * one that is cut off waits for its next turn. None is begun while a map's picture
 * or an export is drawn or due, or readers of published maps wait. Nothing
 * runs while nothing is wanted, and nothing of it is stored but the pictures.
 */
export class TablePictures {
  private readonly now: () => number;
  private readonly wants = new Map<string, Want>();
  private readonly setbacks = new Map<string, Setback>();
  private making: Promise<void> | null = null;
  private pausedUntil = -Infinity;
  private timer: ReturnType<typeof setInterval> | null = null;
  constructor(private readonly options: TablePicturesOptions) { this.now = options.now ?? Date.now; }

  /** The picture that is kept of a table as it is here, or null. The read
   * takes its time: the caller asks again after it whether the table is still
   * this one, and whether whoever asked may still read it. */
  async kept(table: Table, theme: TablePictureTheme, width: TablePictureWidth): Promise<Buffer | null> {
    const ground = groundOf(table, theme);
    return ground === null ? null : readTablePicture(tablePictureName(table, theme, groundKey(ground), width));
  }

  /** Has a picture made that is not kept yet, for somebody who may read the
   * table now, and says whether it is being made. "None" is for whatever
   * reason, which is no concern of a card's. */
  want(table: Table, ownerId: string, theme: TablePictureTheme): "making" | "none" {
    const ground = groundOf(table, theme);
    if (ground === null) return "none";
    const want: Want = { table, ownerId, theme, ground, askedAt: this.now() };
    const key = keyOf(want);
    if (!(this.options.available ?? pictureRendererAvailable)() || readStorageState().full || storageWritersState().fenced ||
        (this.setbacks.get(key)?.again ?? -Infinity) > this.now() || !tableStands(picturedOf(want))) {
      this.wants.delete(key);
      return "none";
    }
    // One that waits keeps its place in the line, and none is left out of it:
    // there is one for a table and a theme at most.
    this.wants.set(key, want);
    if (!this.timer) {
      this.timer = setInterval(() => this.tick(), LOOK_MS);
      this.timer.unref();
    }
    this.tick();
    return "making";
  }

  /** Begins the picture wanted longest, when nothing goes before it. */
  tick(): void {
    const now = this.now();
    for (const [key, want] of this.wants) if (now - want.askedAt >= WANTED_MS) this.wants.delete(key);
    if (this.wants.size === 0) {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      return;
    }
    if (this.making || now < this.pausedUntil || this.othersFirst()) return;
    const [key, want] = this.wants.entries().next().value!;
    this.making = this.make(want).then(
      (made) => { this.setbacks.delete(key); this.wants.delete(key); if (!made) this.remember(key, { failures: 0, again: Infinity }); },
      (error: unknown) => this.settle(key, want, error),
    ).catch((error) => { console.warn("A table's picture could not be settled", error); }).finally(() => { this.making = null; });
  }

  private othersFirst(): boolean {
    const images = renderQueueState(), readers = drawingLine().state();
    return images.active + images.waiting + readers.drawing + readers.waiting > 0 ||
      (this.options.mapsDue ?? (() => activePictureService()?.queue.due ?? false))();
  }

  private settle(key: string, want: Want, error: unknown): void {
    const wanted = this.wants.get(key);
    this.wants.delete(key);
    // It gave way to another image, and goes to the end of the line: one that
    // takes long may be cut off each time, and the others would wait for ever.
    if (error instanceof EvaluationCancelled) { if (wanted) this.wants.set(key, wanted); return; }
    // The table changed or went meanwhile: its card asks for what is there now.
    if (!tableStands(picturedOf(want))) return;
    const code = error && typeof error === "object" && "code" in error ? error.code : null;
    if (code === "render_unavailable") { if (!this.options.available) pictureRendererFailed(); return; }
    this.pausedUntil = this.now() + PAUSE_MS;
    if (code === "storage_full") return;
    const failures = (this.setbacks.get(key)?.failures ?? 0) + 1;
    this.remember(key, { failures, again: this.now() + AGAIN_MS[Math.min(failures, AGAIN_MS.length) - 1] });
  }

  private remember(key: string, setback: Setback): void {
    this.setbacks.delete(key);
    this.setbacks.set(key, setback);
    if (this.setbacks.size > MOST_REMEMBERED) this.setbacks.delete(this.setbacks.keys().next().value!);
  }

  /** Makes one picture and keeps it; false for a table without a shape. */
  private async make(want: Want): Promise<boolean> {
    const { table, theme, ground } = want, pictured = picturedOf(want);
    const scope = tableOwnerWorkScope(table.id);
    const lease = admitResourceWork(scope, [{ table: "data_tables", id: table.id }]);
    try {
      return await inDetachedDeletionWork(lease, () => withStorageWrite(async (writer) => {
        const standing = () => {
          writer.assertCanCommit(); lease.assertCommit();
          if (!tableStands(pictured)) throw new Error("The table changed while its picture was made.");
        };
        standing();
        const shapes = await tableShapes(table, writer.signal);
        const definition = shapes && tablePictureDefinition(shapes, theme);
        if (!definition) return false;
        const budgetMs = limits.assistantLookTimeoutMs;
        const pass = issueTablePass(pictured, Date.now() + budgetMs + 10_000);
        try {
          const image = await renderTableImage(scope, {
            url: this.options.baseUrl + tablePicturePage(table.id), credential: pass, definition, picture: tablePictureRequest(shapes),
            budgetMs, signal: writer.signal, standing, driver: this.options.driver,
          });
          if (image === "busy") throw new EvaluationCancelled();
          const sizes = wholeTablePicture(image, { table: table.id, style: ground, shapes: shapes.features.length });
          await keepTablePicture(sizes.map((bytes, i) => ({ name: tablePictureName(table, theme, groundKey(ground), TABLE_PICTURE_WIDTHS[i]), bytes })), standing);
          return true;
        } finally { revokeTablePass(pass); }
      }));
    } finally { lease.release(); }
  }

  async drain(): Promise<void> { await this.making; }
  get busy(): boolean { return this.making !== null; }
  clear(): void { this.wants.clear(); this.setbacks.clear(); }
  /** What is wanted, what is known not to come, and whether it looks for
   * work, for the proofs that nothing is left and nothing runs unasked. */
  heldForTests(): { wanted: string[]; setbacks: string[]; looking: boolean } {
    return { wanted: [...this.wants.keys()], setbacks: [...this.setbacks.keys()], looking: this.timer !== null };
  }
}

/** What a table's picture stands on, or null for a table that has none. */
const groundOf = (table: Table, theme: TablePictureTheme): string | null => (table.geometryColumn ? previewBasemaps()[theme] : null);
const picturedOf = ({ table, ownerId }: Want): PicturedTable => ({ id: table.id, ownerId, file: table.file });
const groundKey = (style: string) => createHash("sha256").update(JSON.stringify([TABLE_PICTURE_RECIPE, style])).digest("hex").slice(0, 12);
const keyOf = ({ table, theme, ground }: Want) => tablePictureName(table, theme, groundKey(ground), 0);

const key = Symbol.for("dezfil.table-pictures");
const host = process as typeof process & { [key]?: TablePictures };
/** The one service of this process, there from the first card that asks. */
export function tablePictures(): TablePictures {
  if (!host[key]) {
    const service = host[key] = new TablePictures({ baseUrl: `http://127.0.0.1:${process.env.PORT ?? "3000"}` });
    registerRetainedStore({ drain: () => service.drain(), busy: () => service.busy, clear: () => service.clear() });
  }
  return host[key];
}
