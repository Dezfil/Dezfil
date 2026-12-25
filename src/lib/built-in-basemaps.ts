import { builtInAddressesAt, DEFAULT_BUILT_IN_HOST, type BuiltInAddresses } from "./basemap-default-host";

/**
 * Where the built-in styles come from, for the server alone: the one place
 * that knows, and everything else asks it. It is in one of three states.
 *
 * - `default`: no host is named, and the styles come from the default host.
 * - `own`: the operator named a host that serves the three styles at the
 *   names the default host uses, under the address given.
 * - `unusable`: something is named that is no such address. There is then no
 *   address at all: falling back to the default host would send browsers to
 *   the very host the operator set out to avoid.
 */
export type BuiltInHost =
  | { readonly state: "default" | "own"; readonly base: string }
  | { readonly state: "unusable"; readonly base: null };

/** The base address a value names, or null for one that names none: an http
 * or https address that may carry a path and carries no query, no fragment,
 * no user name and no password. A slash at its end changes nothing. */
function baseOf(value: string): string | null {
  const text = value.trim();
  if (!/^https?:\/\//i.test(text) || /[?#]/.test(text)) return null;
  let url: URL;
  try { url = new URL(text); } catch { return null; }
  if (url.username !== "" || url.password !== "") return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

/** The state a value of the variable puts the instance in; empty is unset. */
export function builtInHostFor(value: string | undefined): BuiltInHost {
  if (value === undefined || value === "") return { state: "default", base: DEFAULT_BUILT_IN_HOST };
  const base = baseOf(value);
  return base === null ? { state: "unusable", base } : { state: "own", base };
}

/** Where this instance's built-in styles come from. The variable is the
 * operator's alone: no admin changes it in Settings. */
export function builtInHost(): BuiltInHost {
  return builtInHostFor(process.env.DEZFIL_BUILT_IN_BASEMAPS_URL);
}

/** Each built-in style's address on that host, or null where it has none. */
export function builtInAddresses(host: BuiltInHost): BuiltInAddresses | null {
  return host.base === null ? null : builtInAddressesAt(host.base);
}
