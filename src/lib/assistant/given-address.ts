import { isIP } from "node:net";
import { domainToASCII } from "node:url";
import { ApiError } from "@/lib/api/errors";
import { ConnectionInputError, resolveCreateConnectionInput, resolveUpdateConnectionInput, type ConnectionValues } from "@/lib/postgis/connection-input";
import { SETTING_CATALOGUE } from "@/lib/settings/catalogue";
import { addressOrigin } from "@/lib/settings/disclosure";
import type { ToolDef } from "@/lib/tools/tools";
import { valuesAt } from "./action-metadata";

/**
 * The address a call gives, as its confirmation shows it.
 *
 * The question names the whole address, in the form the request uses: a host
 * name in its ASCII form and other characters percent-encoded, so two
 * addresses that differ never read the same and none can pass for the
 * sentence around it. It names the host once more on its own, since an
 * address can be long and hold another host's name. A database's address is
 * its user, host, port and database, never its password. A service's address
 * may hold a key, so its scheme and host stand for it.
 *
 * An address is read as the operation reads it: spaces around it are taken
 * off, and a database's is what the operation's own parser makes of the call.
 * One that cannot be shown is refused here, never asked about.
 */

type Args = Record<string, unknown>;
type Addressed = Pick<ToolDef, "effects">;

export interface ShownAddress {
  /** The whole address, for `{address}` in the declared words. */
  address: string;
  /** Its host alone, for `{host}`. */
  host: string;
  /** Arguments that complete the call, so that what was shown is what runs. */
  completes?: Args;
}

/** A call whose address cannot be shown. The assistant is told, and nobody
 * is asked to agree to an address they cannot see. */
export class AddressRefusal extends ApiError {
  constructor(reason = "The address in this call cannot be read.") {
    super("invalid_request", `${reason} Nothing was asked and nothing was sent.`, 400);
  }
}

function given(tool: Addressed, args: Args): unknown[] {
  return (tool.effects.givenAddress?.arguments ?? []).flatMap((path) => valuesAt(args, path))
    .filter((value) => value !== undefined && value !== null);
}

/** Whether the call gives an address its operation contacts. */
export function givesAddress(tool: Addressed, args: Args): boolean {
  return given(tool, args).length > 0;
}

/** `saved` is what the call changes, as its read answers it: null when the
 * read gave nothing, undefined for a call that changes nothing saved. */
export function shownAddress(tool: Addressed, args: Args, saved?: unknown): ShownAddress {
  const declared = tool.effects.givenAddress!;
  if (declared.kind === "services") return serviceAddresses(declared.arguments, args);
  if (declared.kind === "database") return databaseAddress(args, saved);
  return webAddress(given(tool, args)[0]);
}

function webAddress(value: unknown): ShownAddress {
  let url: URL;
  try {
    if (typeof value !== "string") throw new AddressRefusal();
    url = new URL(value.trim());
  } catch { throw new AddressRefusal(); }
  return { address: url.href, host: hostOf(url) };
}

/** Who is contacted. A cloud storage link names a bucket, and its store is
 * the provider's or the instance's own. */
function hostOf(url: URL): string {
  if (url.protocol === "http:" || url.protocol === "https:") return url.hostname;
  return `cloud storage (${url.protocol === "az:" ? "container" : "bucket"} ${url.hostname})`;
}

function serviceAddresses(keys: readonly string[], args: Args): ShownAddress {
  const shown = keys.flatMap((key) => {
    const value = args[key];
    // Nothing given, or an empty text, which clears: no address.
    if (value === undefined || value === null || (typeof value === "string" && !value.trim())) return [];
    const origin = typeof value === "string" ? addressOrigin(value.trim()) : null;
    if (!origin) throw new AddressRefusal();
    return [`${SETTING_CATALOGUE.find((setting) => setting.key === key)?.label ?? key} at ${origin}`];
  });
  const address = shown.join(", ") || "none";
  return { address, host: address };
}

/** The destination as the operation will read it from the call, over the
 * saved connection's where it changes one. */
function databaseAddress(args: Args, saved: unknown): ShownAddress {
  if (saved === null) throw new AddressRefusal("The connection this call names could not be read.");
  let values: ConnectionValues;
  try {
    values = saved === undefined ? resolveCreateConnectionInput(args)
      // Only the destination is read here; the stored password stays where it is.
      : resolveUpdateConnectionInput(args, { ...saved as ConnectionValues, password: "stored" }).values;
  } catch (error) { throw new AddressRefusal(error instanceof ConnectionInputError ? error.message : undefined); }
  const { host, port, database, username } = values;
  const shown = hostName(host);
  return {
    address: `postgres://${encodeURIComponent(username)}@${shown}:${port}/${encodeURIComponent(database)}`,
    host: shown,
    ...(saved === undefined ? {} : { completes: { host, port, database, username } }),
  };
}

function hostName(host: string): string {
  const bare = host.replace(/^\[(.*)\]$/, "$1");
  if (isIP(bare) === 6) return `[${bare}]`;
  // The ASCII form is for names alone: of anything else it keeps only the
  // part before the first character no name has, and the lookup keeps all.
  const isName = /^[\p{L}\p{M}\p{N}._-]+$/u.test(host);
  return (isName && domainToASCII(host)) || encodeURIComponent(host);
}
