/** What of a MapLibre map this needs. */
interface CreditMap {
  getContainer(): HTMLElement;
  on(type: "styledata" | "sourcedata", listener: () => void): unknown;
  off(type: "styledata" | "sourcedata", listener: () => void): unknown;
}

/**
 * Starts a small map's credit folded behind its ⓘ. MapLibre opens it by itself
 * once, when the first line of it arrives with the style or a source; it is
 * folded in that same moment, before it is ever drawn open. From then on it is
 * the reader's: what they open stays open while the rest of the map loads.
 */
export function startCreditFolded(map: CreditMap): void {
  const fold = () => {
    const credit = map.getContainer().querySelector(".maplibregl-ctrl-attrib.maplibregl-compact");
    if (!credit) return;
    credit.classList.remove("maplibregl-compact-show");
    credit.removeAttribute("open");
    map.off("styledata", fold);
    map.off("sourcedata", fold);
  };
  // The control listens first, so the credit it has just opened is there.
  map.on("styledata", fold);
  map.on("sourcedata", fold);
  fold();
}
