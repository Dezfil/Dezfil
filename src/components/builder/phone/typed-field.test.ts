import { afterEach, expect, it, vi } from "vitest";
import { showTypedField } from "./typed-field";

/** The field one types in, when the phone's keyboard has made the builder's
 * card lower: a card that scrolls, with its foot at 300. */

const card = (more: object = {}) => ({ scrollHeight: 900, clientHeight: 200, overflowY: "auto", scrollTop: 40, parentElement: null, getBoundingClientRect: () => ({ bottom: 300 }), ...more });
const typingIn = (bottom: number, box: object, kind = "input") => {
  const row = { scrollHeight: 30, clientHeight: 30, overflowY: "visible", parentElement: box };
  vi.stubGlobal("getComputedStyle", ({ overflowY }: { overflowY: string }) => ({ overflowY }));
  vi.stubGlobal("document", { activeElement: { parentElement: row, matches: (selector: string) => selector.split(", ").includes(kind), getBoundingClientRect: () => ({ bottom }) } });
  showTypedField();
};
afterEach(() => vi.unstubAllGlobals());

it("comes up from under the card's foot", () => {
  const box = card();
  typingIn(420, box);
  expect(box.scrollTop).toBe(40 + 120 + 8);
});

it("stays where it is in view, and where nothing is typed in", () => {
  const box = card();
  typingIn(250, box);
  typingIn(420, box, "button");
  expect(box.scrollTop).toBe(40);
});
