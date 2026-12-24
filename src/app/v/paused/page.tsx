import { notFound } from "next/navigation";
import { PublishedNotice } from "@/components/viewer/PublishedNotice";
import { publicAccessPaused } from "@/lib/auth/public-pause";

/** Drawn at each request: a page built ahead would answer a stored copy as
 * not modified, and hold the choice of the build. */
export const dynamic = "force-dynamic";

/** What every address under the published root shows while public access is
 * paused: the front check serves this page there, under the status it sets.
 * It names no map, so it takes the view's default theme, as the not-found
 * page does; and while nothing is paused its own address is no map either. */
export default function PublishedPausedPage() {
  if (!publicAccessPaused()) notFound();
  return (
    <div data-published-view data-view-theme="dark">
      <PublishedNotice title="Map unavailable" line="Try again later." />
    </div>
  );
}
