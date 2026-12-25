import { BUILT_IN_STYLES, type BasemapStyle } from "@/lib/basemap";
import { DEFAULT_BUILT_IN_ADDRESSES } from "@/lib/basemap-default-host";
import type { PictureBasemaps } from "@/lib/picture-credit";

/** The built-in styles as an instance that names no host for them hands
 * them to a surface: at the default host. */
export const BASEMAPS: (BasemapStyle & { url: string })[] =
  BUILT_IN_STYLES.map((style) => ({ ...style, url: DEFAULT_BUILT_IN_ADDRESSES[style.key] }));

/** What such an instance hands a page of map pictures. */
export const BUILT_IN_PICTURE_BASEMAPS: PictureBasemaps = {
  basemaps: BASEMAPS,
  defaultUrl: BASEMAPS[0].url,
  overrideUrl: null,
  overrideAttribution: [],
};

/** One value of each kind the server cannot use as the built-in basemaps'
 * host, by what is wrong with it. Each carries `SEEDED` where it holds text
 * of its own, so a test can hold that no answer shows any part of it. */
export const UNUSABLE_BUILT_IN_HOSTS: readonly (readonly [string, string])[] = [
  ["text that is no web address", "SEEDED maps"],
  ["a user name", "https://SEEDED-user@seeded.example"],
  ["a password and no user name", "https://:SEEDED-password@seeded.example"],
  ["a query", "https://seeded.example/maps?key=SEEDED-key"],
  ["a fragment", "https://seeded.example/maps#SEEDED-part"],
  ["another scheme", "ftp://seeded.example/SEEDED-folder"],
];
