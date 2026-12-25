import { resolvePublication } from "@/lib/publish/publication-scope";
import { notFound } from "next/navigation";
import { PublishedPaused } from "@/components/viewer/PublishedPaused";
import { PublishedView } from "@/components/viewer/PublishedView";
import { publicAccessPaused } from "@/lib/auth/public-pause";
import { basemapUrl, readerBasemapChoices } from "@/lib/basemap-offer";
import { opensFramed } from "@/lib/map-opening";
import { getPublishedThemeByToken } from "@/lib/metadata/maps";
import { instanceDefaults } from "@/lib/settings/defaults";

export default async function PublishedPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ embed?: string }>;
}) {
  const { token } = await params;
  // The generated embed snippet marks its URL and the marked view renders
  // the reduced control set. Read server-side and handed down, per the
  // house rule at (workspace)/maps/[id] — a client-side URL sniff races
  // the router's history commit.
  const { embed } = await searchParams;
  // Before the link is looked up, as every published operation asks it.
  if (publicAccessPaused()) return <PublishedPaused />;
  const publication = resolvePublication(token);
  if (!publication) notFound();
  // data-published-view pins the published chrome scope (earlier typefaces,
  // page texture) independent of light/dark; data-view-theme carries the
  // authored default, server-stamped so the first paint is right. That
  // stamp is the whole story — the reader's switch is load-local, so there
  // is no pre-paint script to overlay a remembered choice, and no hydration
  // mismatch to suppress. Unavailable tokens are refused before rendering.
  const authored = getPublishedThemeByToken(token) ?? "dark";
  // The reader is not signed in: the styles this instance serves itself
  // (Satellite) are handed down at the publication's own address.
  return (
    <div data-published-view data-view-theme={authored}>
      <PublishedView
        token={token}
        basemapUrl={basemapUrl()}
        basemaps={readerBasemapChoices(token)}
        embedded={embed === "1"}
        framed={opensFramed(publication.map.viewport, instanceDefaults())}
      />
    </div>
  );
}
