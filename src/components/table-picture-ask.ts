import type { TableCardImage } from "./table-card-image";

/** How long a card is in view before it asks: one that is only scrolled past
 * has no picture made. */
export const IN_VIEW_MS = 150;
/** What it leaves between its asks while its picture is being made. The
 * server forgets a picture nobody asks for, so this stays well under that. */
export const AGAIN_MS = [2_000, 3_000, 4_000, 5_000] as const;
/** How long an answer holds for somebody who looks away and comes back. */
export const FRESH_MS = 15_000;

/**
 * One card's asking for one picture, as its table is now and in one theme:
 * when it is seen, and again while the picture is being made and the card is
 * still seen. A picture that is shown is asked about again when the card is
 * seen anew and the last answer is old: whoever lost the table meanwhile is
 * told so, and the picture goes. A failed ask tells nothing: what is shown
 * stays, and the next time the card is seen it is asked again. A table that
 * has no picture is asked about once.
 */
export class TablePictureAsk {
  private seen = false;
  private over = false;
  private asks = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private asking: AbortController | null = null;
  private answeredAt = -Infinity;
  private shown: { tag: string | null } | null = null;

  constructor(
    /** One ask, with the tag of the picture that is shown. */
    private readonly read: (signal: AbortSignal, tag: string | null) => Promise<TableCardImage>,
    /** Shows this picture instead of the one before, or none. */
    private readonly show: (picture: Blob | null) => void,
  ) {}

  /** Whether the card is on the screen now. */
  view(seen: boolean): void {
    if (seen === this.seen) return;
    this.seen = seen;
    if (!seen) this.rest();
    else if (Date.now() - this.answeredAt >= FRESH_MS) this.askIn(IN_VIEW_MS);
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
    const answer = await this.read(asking.signal, this.shown?.tag ?? null).catch(() => null);
    this.asking = null;
    if (this.over || !answer) return;
    if (answer.state === "making") {
      this.put(null);
      this.askIn(AGAIN_MS[Math.min(this.asks++, AGAIN_MS.length - 1)]);
      return;
    }
    this.answeredAt = Date.now();
    this.asks = 0;
    if (answer.state === "same") return;
    this.put(answer.state === "picture" ? answer : null);
    if (answer.state === "none") this.over = true;
  }

  private put(next: { picture: Blob; tag: string | null } | null): void {
    if (next || this.shown) this.show(next && next.picture);
    this.shown = next && { tag: next.tag };
  }
}
