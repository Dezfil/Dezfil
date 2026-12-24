import { notFound } from "next/navigation";
import { PublishedPaused } from "@/components/viewer/PublishedPaused";
import { publicAccessPaused } from "@/lib/auth/public-pause";

/** Drawn at each request: a page built ahead would answer a stored copy as
 * not modified, and hold the choice of the build. */
export const dynamic = "force-dynamic";

/** What every address under the published root shows while public access is
 * paused: the front check serves this page there, under the status it sets.
 * While nothing is paused its own address is no map either. */
export default function PublishedPausedPage() {
  if (!publicAccessPaused()) notFound();
  return <PublishedPaused />;
}
