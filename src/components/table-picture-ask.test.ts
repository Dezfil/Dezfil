import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TableCardImage } from "./table-card-image";
import { AGAIN_MS, FRESH_MS, IN_VIEW_MS, TablePictureAsk } from "./table-picture-ask";

/**
 * When a card asks for its picture: while it is on the screen and there is no
 * answer yet. One that is only scrolled past asks for nothing, and one that
 * left does not go on asking, so the server makes no picture nobody looks at.
 * A picture that is shown is asked about again when somebody comes back to it,
 * since they may have lost the table meanwhile.
 */
const PICTURE = { state: "picture", picture: new Blob(["webp"]), tag: '"a"' } as const;
const SAME = { state: "same" } as const;
const GONE = { state: "gone" } as const;
const MAKING = { state: "making" } as const;
const NONE = { state: "none" } as const;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

/** A card whose asks are answered in this order; null for one that fails. */
function card(...answers: (TableCardImage | null)[]) {
  const signals: AbortSignal[] = [], shown: (Blob | null)[] = [], held: (string | null)[] = [];
  const ask = new TablePictureAsk(async (signal, tag) => {
    signals.push(signal); held.push(tag);
    const answer = answers[signals.length - 1];
    if (!answer) throw new Error("no answer");
    return answer;
  }, (picture) => shown.push(picture));
  const comeBack = async () => { ask.view(false); ask.view(true); await vi.advanceTimersByTimeAsync(IN_VIEW_MS); };
  return { ask, signals, shown, held, comeBack, asks: () => signals.length };
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

it("asks for nothing before the card is seen, and nothing for one that is only scrolled past", async () => {
  const { ask, asks } = card(PICTURE);
  await pass(60_000);
  ask.view(true);
  await pass(IN_VIEW_MS - 1);
  ask.view(false);
  await pass(60_000);
  expect(asks()).toBe(0);
});

it("asks again while the picture is being made, a little later each time, and shows it once", async () => {
  const { ask, asks, shown } = card(MAKING, MAKING, MAKING, MAKING, MAKING, PICTURE);
  ask.view(true);
  await pass(IN_VIEW_MS);
  expect(asks()).toBe(1);
  for (const [i, ms] of [...AGAIN_MS, AGAIN_MS.at(-1)!].entries()) {
    await pass(ms - 1);
    expect(asks(), `before pause ${i} is over`).toBe(i + 1);
    await pass(1);
    expect(asks(), `after pause ${i}`).toBe(i + 2);
  }
  expect(shown).toEqual([PICTURE.picture]);
  await pass(600_000);
  expect(asks()).toBe(6);
});

it("stops when the card leaves the screen, also while an ask is on its way, and goes on when it is back", async () => {
  const { ask, asks, shown } = card(MAKING, MAKING, PICTURE);
  ask.view(true);
  await pass(IN_VIEW_MS);
  ask.view(false);
  await pass(600_000);
  expect(asks()).toBe(1);
  ask.view(true);
  // The second ask is under way when the card leaves.
  vi.advanceTimersByTime(IN_VIEW_MS);
  ask.view(false);
  await pass(600_000);
  expect([asks(), shown.length]).toEqual([2, 0]);
  ask.view(true);
  await pass(IN_VIEW_MS);
  expect([asks(), shown.length]).toEqual([3, 1]);
});

it("asks no more for a table that has no picture", async () => {
  const { ask, asks, shown } = card(NONE, PICTURE);
  ask.view(true);
  await pass(600_000);
  ask.view(false); ask.view(true);
  await pass(600_000);
  expect([asks(), shown.length]).toEqual([1, 0]);
});

it("leaves a failed ask alone until the card is seen the next time", async () => {
  const { ask, asks, shown } = card(null, PICTURE);
  ask.view(true);
  await pass(600_000);
  expect(asks()).toBe(1);
  ask.view(false); ask.view(true);
  await pass(IN_VIEW_MS);
  expect([asks(), shown.length]).toEqual([2, 1]);
});

it("ends with its card: no ask waits, one under way is called off, and what it brings is not shown", async () => {
  const waiting = card(MAKING, PICTURE);
  waiting.ask.view(true);
  await pass(IN_VIEW_MS);
  waiting.ask.end();
  await pass(600_000);
  expect(waiting.asks()).toBe(1);

  const underWay = card(PICTURE);
  underWay.ask.view(true);
  vi.advanceTimersByTime(IN_VIEW_MS);
  underWay.ask.end();
  await pass(0);
  expect(underWay.signals[0].aborted).toBe(true);
  expect(underWay.shown).toEqual([]);
});

it("asks about the picture it shows again when somebody comes back to it, once the last answer is old", async () => {
  const { ask, asks, shown, held, comeBack } = card(PICTURE, SAME, { ...PICTURE, tag: '"b"' });
  ask.view(true);
  await pass(IN_VIEW_MS);
  // Looked at all the while, or back at once: the answer still holds.
  await pass(FRESH_MS - IN_VIEW_MS - 1);
  await comeBack();
  expect([asks(), held]).toEqual([1, [null]]);
  await pass(FRESH_MS);
  expect(asks()).toBe(1);
  await comeBack();
  expect([asks(), held.at(-1), shown.length]).toEqual([2, '"a"', 1]);
  // That answer counts from when it came.
  await pass(FRESH_MS / 2);
  await comeBack();
  expect(asks()).toBe(2);
  await pass(FRESH_MS);
  await comeBack();
  expect([asks(), held.at(-1), shown.length]).toEqual([3, '"a"', 2]);
  await pass(FRESH_MS);
  await comeBack();
  expect(held.at(-1)).toBe('"b"');
});

it.each([
  ["the table is not there for this person any longer", GONE],
  ["there is no picture of it any longer", NONE],
])("lets go of the picture at once when %s", async (_, answer) => {
  const { ask, shown, held, comeBack } = card(PICTURE, answer, PICTURE);
  ask.view(true);
  await pass(IN_VIEW_MS);
  await pass(FRESH_MS);
  await comeBack();
  expect(shown).toEqual([PICTURE.picture, null]);
  // Whoever gets the table back has its picture again, from nothing.
  if (answer !== GONE) return;
  await pass(FRESH_MS);
  await comeBack();
  expect([held.at(-1), shown.at(-1)]).toEqual([null, PICTURE.picture]);
});

it("lets go of the picture of a table that changed, and goes on asking until there is another", async () => {
  const { ask, asks, shown, comeBack } = card(PICTURE, MAKING, PICTURE);
  ask.view(true);
  await pass(IN_VIEW_MS);
  await pass(FRESH_MS);
  await comeBack();
  expect([asks(), shown.at(-1)]).toEqual([2, null]);
  await pass(AGAIN_MS[0]);
  expect([asks(), shown.at(-1)]).toEqual([3, PICTURE.picture]);
});

it("keeps the picture when the ask fails, and asks again the next time", async () => {
  const { ask, asks, shown, held, comeBack } = card(PICTURE, null, GONE);
  ask.view(true);
  await pass(IN_VIEW_MS);
  await pass(FRESH_MS);
  await comeBack();
  expect([asks(), shown]).toEqual([2, [PICTURE.picture]]);
  await comeBack();
  expect([asks(), held.at(-1), shown.at(-1)]).toEqual([3, '"a"', null]);
});
