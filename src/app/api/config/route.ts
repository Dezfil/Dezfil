import { roundedStorageState } from "@/lib/system/storage-state";
import { readInstanceLimits } from "@/lib/instance-limit-read";
import { externalSignIn } from "@/lib/auth/external-sign-in/config";
import { NextResponse } from "next/server";
import {
  basemapOverrideUrl,
  basemapUrl,
  offeredBasemaps,
  singleMapStylesAllowed,
} from "@/lib/basemap-offer";
import { offeredLibraryStyles } from "@/lib/basemap-library";
import { PALETTES } from "@/lib/style/palettes";
import { limits } from "@/lib/limits";
import { geocoderConfigured } from "@/lib/search/provider";
import { instanceDefaults, reportedDefaults } from "@/lib/settings/defaults";
import { authFailure, privateResponse, requireRequestAuth } from "@/lib/auth/http";
import { pauseNotice } from "@/lib/auth/pause-notice";
import { publicAccessPaused } from "@/lib/auth/public-pause";
import { securitySettings } from "@/lib/auth/security-settings";
import { catalogueInUse } from "@/lib/templates/catalogue-address";

/** Runtime client configuration (basemaps, palettes, limits worth showing in
 * the UI, what new things start with, whether the template catalogue is in
 * use, whether public access is paused, the rules every account follows and
 * the shortest password). */
export async function GET(request: Request) {
  try {
    const { account } = requireRequestAuth(request);
    const security = securitySettings();
    return privateResponse(NextResponse.json({
      storage: roundedStorageState(),
      instanceLimits: readInstanceLimits(),
      externalSignIn: { enabled: externalSignIn().enabled },
      basemapUrl: basemapUrl(),
      basemapOverrideUrl: basemapOverrideUrl(),
      // The styles a person may choose: those an admin hid are left out.
      basemaps: offeredBasemaps(),
      // The styles an admin added to the library and offers: a map that
      // takes one keeps its own copy.
      basemapStyles: offeredLibraryStyles(),
      // Whether a map may take a style address the library does not offer.
      singleMapStyles: singleMapStylesAllowed(),
      palettes: PALETTES,
      renderCapFeatures: limits.renderCapFeatures,
      previewRows: limits.previewRows,
      // The largest area one import may cover, so that a page can say so
      // before it asks. An Overture theme takes a share of its own.
      importAreaKm2: { overture: limits.overtureMaxKm2, osm: limits.osmMaxKm2 },
      // Configured-or-not only: the URL itself — which may carry a key —
      // never reaches the browser.
      geocoderConfigured: geocoderConfigured(),
      defaults: reportedDefaults(instanceDefaults()),
      templates: { catalogue: catalogueInUse() },
      // While true, published maps answer nobody, whatever their state.
      publicAccessPaused: publicAccessPaused(),
      // What this account reads about it on every page, null while they are open.
      publishedPause: pauseNotice(account.isAdmin),
      // The rules every account follows, keyed and valued as the change operation takes them.
      rules: security.rules,
      passwordMin: security.passwordMin,
    }));
  } catch (error) { return authFailure(error); }
}
