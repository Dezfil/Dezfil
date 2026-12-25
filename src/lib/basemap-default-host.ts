/**
 * The host the built-in basemap styles come from while the operator names
 * none, and the names a host serves the three styles under: OpenFreeMap's
 * own, so a copy of its software answers at them as it stands.
 *
 * Few may read the default addresses. What a map is drawn from is asked of
 * `built-in-basemaps.ts`, which knows whether a host of the operator's own
 * is set; an address taken from here in its place would send a browser back
 * to the default host. The other readers record or recognise the past: where
 * a template's pictures were drawn, and which old pictures stand on a
 * built-in style. No import here: the docs picture script reads this file
 * as plain Node does.
 */
export const DEFAULT_BUILT_IN_HOST = "https://tiles.openfreemap.org";

const STYLE_PATHS = { dark: "styles/dark", light: "styles/positron", streets: "styles/liberty" } as const;

/** The address of each built-in style, by its key. */
export type BuiltInAddresses = Readonly<Record<keyof typeof STYLE_PATHS, string>>;

/** The three styles' addresses under a host's base address, which carries
 * no slash at its end. */
export function builtInAddressesAt(base: string): BuiltInAddresses {
  return { dark: `${base}/${STYLE_PATHS.dark}`, light: `${base}/${STYLE_PATHS.light}`, streets: `${base}/${STYLE_PATHS.streets}` };
}

export const DEFAULT_BUILT_IN_ADDRESSES: BuiltInAddresses = builtInAddressesAt(DEFAULT_BUILT_IN_HOST);
