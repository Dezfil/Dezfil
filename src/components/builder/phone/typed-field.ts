/**
 * The phone's keyboard makes the builder's card lower from its foot up, and
 * the field one has just pressed may be in the part that goes. It is pushed
 * up in the card, so that one sees what one types.
 */
export function showTypedField(): void {
  const field = document.activeElement;
  if (!field?.matches("input, select, textarea")) return;
  let box = field.parentElement;
  while (box && !(box.scrollHeight > box.clientHeight && getComputedStyle(box).overflowY === "auto")) box = box.parentElement;
  const under = box ? field.getBoundingClientRect().bottom + AIR - box.getBoundingClientRect().bottom : 0;
  if (box && under > 0) box.scrollTop += under;
}

/** Between the field and the card's foot. */
const AIR = 8;
