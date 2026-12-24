import { PublishedNotice } from "./PublishedNotice";

/** What a published page shows while public access is paused: it names no map,
 * so it takes the published view's default theme, as the not-found page does. */
export function PublishedPaused() {
  return (
    <div data-published-view data-view-theme="dark">
      <PublishedNotice title="Map unavailable" line="Try again later." />
    </div>
  );
}
