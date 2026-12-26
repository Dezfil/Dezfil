import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CardMouseSensor, CardTouchSensor } from "./reorder-sensors";

/**
 * Where a drag of a card may begin: on the card, not on its controls, and not
 * at all in the builder on a phone, where the same finger scrolls the list.
 */

class Part { constructor(private control: boolean) {} closest() { return this.control ? this : null; } }
const page = { clientWidth: 1280, clientHeight: 800 };
beforeEach(() => {
  Object.assign(page, { clientWidth: 1280, clientHeight: 800 });
  vi.stubGlobal("document", { documentElement: page });
  vi.stubGlobal("Element", Part);
});
afterEach(() => vi.unstubAllGlobals());

const [card, control] = [new Part(false), new Part(true)];
const touched = (target: unknown) => CardTouchSensor.activators[0].handler({ nativeEvent: { target } } as never);
const pressed = (target: unknown, button = 0) => CardMouseSensor.activators[0].handler({ nativeEvent: { target, button } } as never);

it("begins on the card and not on its controls", () => {
  expect([touched(card), touched(control)]).toEqual([true, false]);
  expect([pressed(card), pressed(control), pressed(card, 2)]).toEqual([true, false, false]);
});

it("begins nowhere in the builder on a phone", () => {
  Object.assign(page, { clientWidth: 390, clientHeight: 844 });
  expect([touched(card), pressed(card)]).toEqual([false, false]);
});
