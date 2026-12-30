import type { TableCardImage } from "./table-card-image";

/** How long a card is in view before it asks: one that is only scrolled past
 * has no picture made. */
export const IN_VIEW_MS = 150;
/** What it leaves between its asks while its picture is being made. The
 * server forgets a picture nobody asks for, so this stays well under that. */
export const AGAIN_MS = [2_000, 3_000, 4_000, 5_000] as const;

/**
 * One card's asking for one picture, as its table is now and in one theme:
 * when it is seen, again while the picture is being made and the card is still
 * seen, and no more once there is an answer. An ask that failed is repeated
 * when the card comes into view the next time.
 */
export class TablePictureAsk {
  private seen = false;
  private over = false;
  private asks = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private asking: AbortController | null = null;

  constructor(
    private readonly read: (signal: AbortSignal) => Promise<TableCardImage>,
    private readonly show: (picture: Blob) => void,
  ) {}

  /** Whether the card is on the screen now. */
  view(seen: boolean): void {
    if (seen === this.seen) return;
    this.seen = seen;
    if (seen) this.askIn(IN_VIEW_MS);
    else this.rest();
  }

  end(): void {
    this.over = true;
    this.rest();
    this.asking?.abort();
  }

  private rest(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private askIn(ms: number): void {
    if (this.over || !this.seen || this.asking) return;
    this.rest();
    this.timer = setTimeout(() => { this.timer = null; void this.ask(); }, ms);
  }

  private async ask(): Promise<void> {
    const asking = this.asking = new AbortController();
    const answer = await this.read(asking.signal).catch(() => null);
    this.asking = null;
    if (this.over || !answer) return;
    if (answer.state === "making") {
      this.askIn(AGAIN_MS[Math.min(this.asks++, AGAIN_MS.length - 1)]);
      return;
    }
    this.over = true;
    if (answer.state === "picture") this.show(answer.picture);
  }
}
