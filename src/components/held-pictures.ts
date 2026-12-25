/**
 * The card pictures this tab fetches ahead and holds, so a page that shows
 * them draws them with its first paint instead of waiting for each one. The
 * browser's own cache keeps their bytes; holding the images spares the page
 * even that read. In memory only, and bounded.
 */

/** More than the templates' cards; the one held longest leaves first. */
const MOST = 120;
const held = new Map<string, HTMLImageElement>();

/** Whether the person asked their browser to save data, as on a metered
 * connection: then nothing is fetched before it is shown. */
function savesData(): boolean {
  return (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
}

/** Fetch and hold these pictures once the page has nothing better to do,
 * behind everything the page itself asks for. Answers how to call it off. */
export function holdPicturesWhenIdle(addresses: readonly string[]): () => void {
  if (savesData()) return () => {};
  const wanted = addresses.filter((address) => !held.has(address)).slice(0, MOST);
  if (wanted.length === 0) return () => {};
  const fetchAll = () => {
    for (const address of wanted) {
      const image = new Image();
      image.fetchPriority = "low";
      // One that did not load is asked for again where it is shown.
      image.onerror = () => held.delete(address);
      image.src = address;
      held.set(address, image);
    }
    for (const oldest of held.keys()) {
      if (held.size <= MOST) break;
      held.delete(oldest);
    }
  };
  // Safari has no idle callback: a moment later there.
  if (typeof window.requestIdleCallback !== "function") {
    const timer = setTimeout(fetchAll, 1_000);
    return () => clearTimeout(timer);
  }
  const idle = window.requestIdleCallback(fetchAll);
  return () => window.cancelIdleCallback(idle);
}

export function dropHeldPicturesForTests(): void {
  held.clear();
}
