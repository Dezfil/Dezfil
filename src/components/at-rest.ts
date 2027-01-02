/**
 * For what a page fetches before anybody asked for it: once the page has
 * nothing better to do, and not where the person pays for what is fetched.
 */

/** Whether the person asked their browser to save data, as on a metered
 * connection: then nothing is fetched before it is shown. */
export function savesData(): boolean {
  return (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
}

/** Works once the page is idle. Answers how to call it off. */
export function whenIdle(work: () => void): () => void {
  // Safari has no idle callback: a moment later there.
  if (typeof window.requestIdleCallback !== "function") {
    const timer = setTimeout(work, 1_000);
    return () => clearTimeout(timer);
  }
  const idle = window.requestIdleCallback(work);
  return () => window.cancelIdleCallback(idle);
}
