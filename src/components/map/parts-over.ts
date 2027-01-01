import type { PartBox } from "@/lib/fit-camera";

/** What stands over the map on a phone and takes a piece of its edges: in the
 * builder the two columns of buttons, the time strip and the credit, and on a
 * small published page its buttons. What covers a whole edge, the row at the
 * top or the card, is the page's own padding. */
const OVER = "[data-builder-buttons], [data-time-dock], [data-map-credit], [data-viewer-controls]";
/** The pages that have them: the builder on a phone, and a published page,
 * which may be shown over the builder. */
const PAGES = "[data-builder-phone], [data-published-view]";

/**
 * The parts that stand over this map now, in the map's own pixels. In a wide
 * window there are none to tell: the view an author gives a map there is the
 * one that everybody gets, so it has the data in its middle, whatever stands
 * over the author's own map. On a phone they are measured where they are, as a
 * pop-up measures them (popup-in-frame.ts): a column breaks in two on a low
 * screen. One that glides is measured where it comes to rest: the strip and the
 * credit rise with the card.
 */
export function partsOver(map: HTMLElement): PartBox[] {
  const drawn = [...document.querySelectorAll<HTMLElement>(OVER)].filter((part) =>
    part.offsetWidth > 0 && part.offsetHeight > 0 && (part.checkVisibility?.({ visibilityProperty: true }) ?? true));
  const page = drawn.length > 0 && map.closest(PAGES);
  if (!page) return [];
  const over = drawn.filter((part) => part.closest(PAGES) === page);
  return atRest([map, ...over], () => {
    const from = map.getBoundingClientRect();
    return over.map((part) => {
      const { left, top, right, bottom } = part.getBoundingClientRect();
      return { left: left - from.left, top: top - from.top, right: right - from.left, bottom: bottom - from.top };
    });
  });
}

/** What `measure` reads with every glide of these elements at its end. Each
 * is put back at once, before anything is painted, and goes on as it was. */
function atRest<T>(elements: readonly HTMLElement[], measure: () => T): T {
  const glides = (document.getAnimations?.() ?? []).flatMap((glide) => {
    const { target } = (glide.effect ?? {}) as Partial<KeyframeEffect>, was = glide.currentTime;
    const end = glide.effect?.getComputedTiming().endTime;
    return target && typeof was === "number" && typeof end === "number" && was < end && Number.isFinite(end) && elements.some((element) => target.contains(element))
      ? [{ glide, was, end }] : [];
  });
  for (const { glide, end } of glides) glide.currentTime = end;
  const measured = measure();
  for (const { glide, was } of glides) glide.currentTime = was;
  return measured;
}
