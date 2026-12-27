import { basemapUrl, readerBasemapChoices } from "@/lib/basemap-offer";
import { opensFramed } from "@/lib/map-opening";
import { operatorPage } from "@/lib/operator-links";
import { instanceDefaults } from "@/lib/settings/defaults";
import type { resolvePublication } from "./publication-scope";

type Publication = NonNullable<ReturnType<typeof resolvePublication>>;

/**
 * What a published link's page is made from, the address it is opened at
 * aside: the page takes all of it from here, and the view's tag names it
 * (publication-tag.ts), so whoever kept both learns from the view alone
 * whether the page still stands.
 */
export function publishedPage({ map, publishedTheme, scope }: Publication) {
  return {
    name: map.name,
    theme: publishedTheme ?? "dark",
    basemapUrl: basemapUrl(),
    // The reader is not signed in: the styles this instance serves itself
    // (Satellite) are handed down at the publication's own address.
    basemaps: readerBasemapChoices(scope.token),
    framed: opensFramed(map.viewport, instanceDefaults()),
    operatorPage: operatorPage(),
  };
}
