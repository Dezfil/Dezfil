import { isIP } from "node:net";
import { domainToASCII } from "node:url";
import { parseConnectionUrl } from "@/lib/postgis/connection-input";
import type { ToolDef } from "@/lib/tools/tools";
import { valuesAt } from "./action-metadata";

/**
 * The address a call gives, as its confirmation shows it.
 *
 * The question names the whole address, in the form the request uses: a host
 * name in its ASCII form and other characters percent-encoded, so two
 * addresses that differ never read the same and none can pass for the
 * sentence around it. A database's address is its user, host, port and
 * database, read by the operation's own parser, never its password.
 */

type Args = Record<string, unknown>;

/** What stands for an address the operation will refuse to read as well. */
const UNREADABLE = "an address that cannot be read";

function given(tool: Pick<ToolDef, "effects">, args: Args): unknown[] {
  return (tool.effects.givenAddress?.arguments ?? []).flatMap((path) => valuesAt(args, path))
    .filter((value) => value !== undefined && value !== null);
}

/** Whether the call gives an address its operation contacts. */
export function givesAddress(tool: Pick<ToolDef, "effects">, args: Args): boolean {
  return given(tool, args).length > 0;
}

export function shownAddress(tool: Pick<ToolDef, "effects">, args: Args): string {
  if (tool.effects.givenAddress?.kind === "database") return databaseAddress(args) ?? UNREADABLE;
  const [address] = given(tool, args);
  try { return new URL(String(address)).href; } catch { return UNREADABLE; }
}

const text = (value: unknown): string | undefined =>
  (typeof value === "string" || typeof value === "number") && String(value).trim() ? String(value).trim() : undefined;

function databaseAddress(args: Args): string | null {
  let parsed: ReturnType<typeof parseConnectionUrl> = {};
  if (args.url !== undefined && args.url !== null) {
    try { parsed = parseConnectionUrl(String(args.url)); } catch { return null; }
  }
  const host = text(args.host) ?? text(parsed.host);
  if (!host) return null;
  const user = text(args.username) ?? text(parsed.username), port = text(args.port) ?? text(parsed.port);
  const database = text(args.database) ?? text(parsed.database);
  return `postgres://${user ? `${encodeURIComponent(user)}@` : ""}${hostName(host)}${port ? `:${encodeURIComponent(port)}` : ""}${database ? `/${encodeURIComponent(database)}` : ""}`;
}

function hostName(host: string): string {
  const bare = host.replace(/^\[(.*)\]$/, "$1");
  if (isIP(bare) === 6) return `[${bare}]`;
  // The ASCII form is for names alone: of anything else it keeps only the
  // part before the first character no name has, and the lookup keeps all.
  const isName = /^[\p{L}\p{M}\p{N}._-]+$/u.test(host);
  return (isName && domainToASCII(host)) || encodeURIComponent(host);
}
