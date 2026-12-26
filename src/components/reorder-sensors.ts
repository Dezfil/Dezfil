import type { MouseEvent as ReactMouseEvent, TouchEvent as ReactTouchEvent } from "react";
import { MouseSensor, TouchSensor } from "@dnd-kit/core";
import { builderPhoneNow } from "./builder/phone/builder-phone";

/**
 * What a card is dragged by, for every list whose cards are put in order: the
 * layers, the widgets and the legend's entries. The whole card is a grab
 * surface, except its controls and what it holds open. In the builder on a
 * phone none of it is: the list scrolls under the same finger.
 */
function dragAllowed(target: EventTarget | null): boolean {
  return builderPhoneNow() === null && !(
    target instanceof Element &&
    target.closest("input, textarea, select, [data-no-dnd]")
  );
}

export class CardMouseSensor extends MouseSensor {
  static activators = [
    {
      eventName: "onMouseDown" as const,
      handler: ({ nativeEvent }: ReactMouseEvent) =>
        nativeEvent.button === 0 && dragAllowed(nativeEvent.target),
    },
  ];
}

export class CardTouchSensor extends TouchSensor {
  static activators = [
    {
      eventName: "onTouchStart" as const,
      handler: ({ nativeEvent }: ReactTouchEvent) =>
        dragAllowed(nativeEvent.target),
    },
  ];
}
