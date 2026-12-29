/**
 * The reach the header card can afford.
 *
 * A surface lends the card a minimum width, its pane's right edge. That
 * minimum is a floor only while the row can pay for it: the actions
 * beside the card do not shrink, so a floor wider than the room they
 * leave would push them out of the viewport. The reach is therefore
 * clamped to the room the card's siblings leave, measured from the row
 * itself so the run dock's status text, the builder's search control and
 * a narrower window all count the moment they appear.
 *
 * A sibling may give way for the reach: one marked `data-header-yields`
 * (the builder's search field) narrows, down to its minimum width, by
 * what the card needs beyond the room the row leaves at rest. Its rest
 * and its minimum are measured, never copied, and the stylesheet does the
 * narrowing. It gives nothing while the row is short for the path itself:
 * which part is cut then is the stylesheet's order, and a reach that asked
 * for more would turn it around.
 */

export type RowGeometry = {
  /** The card's left edge, viewport px. */
  cardLeft: number;
  /** The row's content-box right edge, viewport px. */
  contentRight: number;
  /** The row's column gap between flex items. */
  gap: number;
  /** The widths of the row's other flex items at rest, whatever their order. */
  siblingWidths: number[];
  /** The card's own width at rest. It fills the room when the row is short. */
  cardWidth: number;
  /** What the siblings that yield can give together: each one's rest
   * width less its minimum. */
  give?: number;
};

/** The widest the card may be before a sibling would leave the row. */
export function roomForCard(g: RowGeometry): number {
  const others = g.siblingWidths.reduce((sum, w) => sum + w, 0);
  return g.contentRight - g.cardLeft - others - g.gap * g.siblingWidths.length;
}

/** The card's minimum width: the pane's reach, no wider than the room,
 * counting what the yielding siblings can give while the path is whole. */
export function affordableReach(paneRight: number, g: RowGeometry): number {
  const room = roomForCard(g);
  const give = room - g.cardWidth > 0.5 ? (g.give ?? 0) : 0;
  return Math.max(0, Math.min(paneRight - g.cardLeft, room + give));
}

/** The row's siblings that may give way for the card's reach. */
function yieldingItems(card: HTMLElement): HTMLElement[] {
  const row = card.parentElement;
  return row ? rowItems(row).filter((item) => item !== card && item.hasAttribute("data-header-yields")) : [];
}

/** A yielding sibling's rest and least widths, read while the card holds no reach. */
function yieldOf(item: HTMLElement): { width: number; least: number } {
  const width = item.getBoundingClientRect().width;
  const least = parseFloat(getComputedStyle(item).minWidth);
  return { width, least: Number.isFinite(least) ? Math.min(width, least) : width };
}

/** The row's flex items, looking through `display: contents` slots the
 * shell uses as portal targets: their children are the items. One the
 * stylesheet puts away takes no room and no gap. */
export function rowItems(row: HTMLElement): HTMLElement[] {
  return Array.from(row.children).flatMap((child) => {
    if (!(child instanceof HTMLElement)) return [];
    const { display } = getComputedStyle(child);
    return display === "none" ? [] : display === "contents" ? rowItems(child) : [child];
  });
}

/** Reads the row around the card at rest: the card holds no reach while the
 * row is read, so nothing in it is squeezed into the reading. Null before
 * the card is in a row. */
export function measureRow(card: HTMLElement): RowGeometry | null {
  const row = card.parentElement;
  if (!row) return null;
  const held = card.style.minWidth;
  card.style.removeProperty("min-width");
  try {
    const style = getComputedStyle(row);
    const rect = row.getBoundingClientRect();
    const own = card.getBoundingClientRect();
    return {
      cardLeft: own.left,
      cardWidth: own.width,
      contentRight: rect.right - parseFloat(style.paddingRight),
      gap: parseFloat(style.columnGap) || 0,
      siblingWidths: rowItems(row)
        .filter((item) => item !== card)
        .map((item) => item.getBoundingClientRect().width),
      give: yieldingItems(card).map(yieldOf).reduce((sum, { width, least }) => sum + width - least, 0),
    };
  } finally {
    if (held) card.style.minWidth = held;
  }
}
