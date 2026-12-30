/**
 * The server-owned PostGIS connection input contract. This module is
 * deliberately browser-safe: the shared form uses the same URL interpreter
 * as the API, while persistence and source contact stay server-side.
 */

import { CHANNEL_BINDING, channelBinding, unsupportedProtection } from "./protection-parameters";

export interface ConnectionValues {
  name: string;
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
  ssl: boolean;
  /** SSL, and the server must show a certificate that a public authority
   * issued for the host as typed. Never true without `ssl`. */
  sslVerify: boolean;
}

export interface ParsedConnectionUrl {
  host?: string;
  port?: string;
  database?: string;
  username?: string;
  password?: string;
  ssl?: boolean;
  /** Stated by verify-full and by require, which asks for SSL alone. */
  sslVerify?: boolean;
  /** What the string asks for that Dezfil cannot use. With an entry here
   * `ssl` and `sslVerify` are true, and stand in its place. */
  leftOut?: string[];
}

export interface ConnectionEndpoint {
  host: string;
  port: number;
}

export class ConnectionInputError extends Error {}

const LABELS: Record<keyof Pick<ConnectionValues, "name" | "host" | "database" | "username" | "password">, string> = {
  name: "Connection name",
  host: "Host",
  database: "Database",
  username: "Username",
  password: "Password",
};

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

const SSL_MODES: Record<string, Pick<ParsedConnectionUrl, "ssl" | "sslVerify">> = {
  "verify-full": { ssl: true, sslVerify: true },
  require: { ssl: true, sslVerify: false },
  prefer: { ssl: false },
  disable: { ssl: false },
  allow: { ssl: false },
};

type Entries = [string, string][];

/** Every value given to the mode, in whatever case its name and the value
 * are written. */
const modesOf = (entries: Entries) =>
  entries.filter(([key]) => key.toLowerCase() === "sslmode").map(([, value]) => value.toLowerCase());

function sslMode(entries: Entries): Pick<ParsedConnectionUrl, "ssl" | "sslVerify"> {
  const supplied = new Set(modesOf(entries).filter(Boolean));
  if (supplied.size === 0) return {};
  const [mode] = supplied;
  if (supplied.size !== 1 || !Object.hasOwn(SSL_MODES, mode)) {
    throw new ConnectionInputError(
      "This URL uses an unsupported or conflicting SSL mode; use verify-full for SSL with the server's certificate checked, require for SSL alone, or prefer, disable or allow for SSL not required.",
    );
  }
  // In another spelling, which Postgres does not know in a URL, a mode can
  // contradict and can ask for more, but no check is left out for it. An
  // empty one in small letters beside it is no mode either.
  return mode === "verify-full" || entries.some(([key, value]) => key === "sslmode" && value !== "") ? SSL_MODES[mode] : {};
}

type Protections = Pick<ParsedConnectionUrl, "ssl" | "sslVerify" | "leftOut">;

/** What a string asks of the connection's protection, or why it is refused.
 * Every occurrence is read, whatever a later one says. `stated` are the
 * entries the mode is taken from, where a URL has more behind a hash. */
function protections(entries: Entries, stated = entries): Protections {
  const ssl = sslMode(stated);
  const name = unsupportedProtection(entries);
  if (name) {
    throw new ConnectionInputError(
      `This connection string uses the unsupported protection parameter ${name}; Dezfil supports connection fields, SSL and the certificate check.`,
    );
  }
  const binding = channelBinding(entries);
  if (!binding) return ssl;
  if (binding === "disputed") {
    throw new ConnectionInputError("This connection string gives channel_binding two different values. Keep one.");
  }
  // Modes are read again from every entry: one behind a hash, which the
  // mode's own reading passes over, still contradicts.
  const weaker = (mode: string) => Object.hasOwn(SSL_MODES, mode) && !SSL_MODES[mode].ssl;
  if (ssl.ssl === false || modesOf(entries).some(weaker)) {
    throw new ConnectionInputError(
      `This connection string contradicts itself: ${CHANNEL_BINDING} asks for a protected connection, and its sslmode does not require SSL. Use sslmode=verify-full, or take ${CHANNEL_BINDING} out.`,
    );
  }
  return { ssl: true, sslVerify: true, leftOut: [CHANNEL_BINDING] };
}

function parseKeyValue(text: string): { values: Record<string, string>; entries: Entries } | null {
  const values: Record<string, string> = {};
  const entries: Entries = [];
  let at = 0;
  while (at < text.length) {
    while (/\s/.test(text[at] ?? "")) at += 1;
    if (at >= text.length) break;
    const key = text.slice(at).match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (!key) return null;
    at += key[0].length;
    let value = "";
    const quote = text[at] === "'" || text[at] === '"' ? text[at++] : null;
    if (quote) {
      let closed = false;
      while (at < text.length) {
        const ch = text[at++];
        if (ch === "\\" && at < text.length) {
          value += text[at++];
        } else if (ch === quote) {
          closed = true;
          break;
        } else {
          value += ch;
        }
      }
      if (!closed || (at < text.length && !/\s/.test(text[at]))) return null;
    } else {
      const start = at;
      while (at < text.length && !/\s/.test(text[at])) at += 1;
      value = text.slice(start, at);
    }
    const name = key[1].toLowerCase();
    values[name] = value;
    entries.push([name, value]);
  }
  return Object.keys(values).length > 0 ? { values, entries } : null;
}

/** Interpret the two accepted Postgres URL forms without retaining the URL. */
export function parseConnectionUrl(value: string): ParsedConnectionUrl {
  const text = value.trim().replace(/^psql\s+/i, "").replace(/^(['"])(.*)\1$/, "$2");
  if (/^postgres(?:ql)?:\/\//i.test(text)) {
    try {
      const parsed = new URL(text);
      if (!/^postgres(?:ql)?:$/.test(parsed.protocol) || !parsed.hostname) {
        throw new Error("invalid");
      }
      // A raw # does not terminate a libpq query. Inspect all protection
      // occurrences from the normalized URL, retaining its whitespace handling
      // and the shipped field and SSL-mode parsing.
      const queryAt = parsed.href.indexOf("?");
      const entries: Entries = [...new URLSearchParams(queryAt < 0 ? "" : parsed.href.slice(queryAt + 1))];
      return {
        host: parsed.hostname,
        port: parsed.port || undefined,
        database: decode(parsed.pathname.replace(/^\//, "")),
        username: decode(parsed.username),
        password: decode(parsed.password),
        ...protections(entries, [...parsed.searchParams]),
      };
    } catch (error) {
      if (error instanceof ConnectionInputError) throw error;
      throw new ConnectionInputError("That does not look like a Postgres URL.");
    }
  }

  const parsed = parseKeyValue(text);
  if (!parsed || !Object.hasOwn(parsed.values, "host")) {
    throw new ConnectionInputError("That does not look like a Postgres URL.");
  }
  const { values, entries } = parsed;
  return {
    host: values.host,
    port: values.port,
    database: values.dbname ?? values.database ?? "",
    username: values.user ?? values.username ?? "",
    password: values.password ?? "",
    ...protections(entries),
  };
}

type Input = Record<string, unknown>;

function has(input: Input, field: string): boolean {
  return Object.prototype.hasOwnProperty.call(input, field);
}

function stringField(
  input: Input,
  field: string,
  trim = true,
): string | undefined {
  if (!has(input, field)) return undefined;
  if (typeof input[field] !== "string") {
    throw new ConnectionInputError(`${LABELS[field as keyof typeof LABELS] ?? field} must be a string.`);
  }
  const value = input[field] as string;
  return trim ? value.trim() : value;
}

function parsedUrl(input: Input): ParsedConnectionUrl {
  if (!has(input, "url")) return {};
  if (typeof input.url !== "string" || !input.url.trim()) {
    throw new ConnectionInputError("That does not look like a Postgres URL.");
  }
  const parsed = parseConnectionUrl(input.url);
  if (parsed.leftOut && (input.ssl === false || input.sslVerify === false)) {
    throw new ConnectionInputError(
      `The connection string asks for a protected connection with ${CHANNEL_BINDING}, so SSL and the certificate check stay on. Leave ssl and sslVerify out, or take ${CHANNEL_BINDING} out of the string.`,
    );
  }
  return parsed;
}

/** What a request's connection string asks for that Dezfil left out. */
export function connectionLeftOut(input: Input): string[] {
  return parsedUrl(input).leftOut ?? [];
}

const USUAL_PORT = 5432;
function portValue(input: Input, fromUrl: ParsedConnectionUrl, fallback: number): number {
  const raw = has(input, "port") ? input.port : (fromUrl.port ?? fallback);
  const port = typeof raw === "string" && raw.trim() ? Number(raw) : raw;
  if (!Number.isInteger(port) || Number(port) <= 0 || Number(port) > 65535) {
    throw new ConnectionInputError("The port is invalid.");
  }
  return Number(port);
}

function sslValue(input: Input, fromUrl: ParsedConnectionUrl, fallback: boolean): boolean {
  if (has(input, "ssl")) {
    if (typeof input.ssl !== "boolean") {
      throw new ConnectionInputError("SSL must be true or false.");
    }
    return input.ssl;
  }
  return fromUrl.ssl ?? fallback;
}

/** The certificate check is part of SSL, so a connection that does not
 * require SSL has none, and one asked for without SSL is refused. */
function sslVerifyValue(input: Input, fromUrl: ParsedConnectionUrl, ssl: boolean, fallback: boolean): boolean {
  if (has(input, "sslVerify")) {
    if (typeof input.sslVerify !== "boolean") {
      throw new ConnectionInputError("The certificate check must be true or false.");
    }
    if (input.sslVerify && !ssl) {
      throw new ConnectionInputError("The certificate check needs SSL. Require SSL, or turn the check off too.");
    }
    return input.sslVerify;
  }
  return ssl && (fromUrl.sslVerify ?? fallback);
}

function requireValues(values: ConnectionValues): ConnectionValues {
  for (const field of ["name", "host", "database", "username", "password"] as const) {
    if (!values[field]) {
      throw new ConnectionInputError(`${LABELS[field]} is required.`);
    }
  }
  return values;
}

function normalizedIpv6Host(host: string): string | null {
  const unbracketed = host.startsWith("[") && host.endsWith("]")
    ? host.slice(1, -1)
    : host;
  if (!unbracketed.includes(":")) return null;
  try {
    const normalized = new URL(`http://[${unbracketed}]/`).hostname;
    return normalized.slice(1, -1).toLowerCase();
  } catch {
    return null;
  }
}

/** Compare stored and candidate destinations without consulting DNS. */
export function connectionEndpointsEqual(
  left: ConnectionEndpoint,
  right: ConnectionEndpoint,
): boolean {
  const leftHost = left.host.trim();
  const rightHost = right.host.trim();
  const leftIpv6 = normalizedIpv6Host(leftHost);
  const rightIpv6 = normalizedIpv6Host(rightHost);
  const hostsEqual = leftIpv6 !== null || rightIpv6 !== null
    ? leftIpv6 !== null && rightIpv6 !== null && leftIpv6 === rightIpv6
    : leftHost.replace(/\.$/, "").toLowerCase() ===
      rightHost.replace(/\.$/, "").toLowerCase();
  return hostsEqual && Number(left.port) === Number(right.port);
}

export function resolveCreateConnectionInput(input: Input): ConnectionValues {
  const fromUrl = parsedUrl(input);
  const ssl = sslValue(input, fromUrl, true);
  return requireValues({
    name: stringField(input, "name") ?? "",
    host: stringField(input, "host") ?? fromUrl.host?.trim() ?? "",
    port: portValue(input, fromUrl, USUAL_PORT),
    database: stringField(input, "database") ?? fromUrl.database?.trim() ?? "",
    username: stringField(input, "username") ?? fromUrl.username?.trim() ?? "",
    password: has(input, "password")
      ? (stringField(input, "password", false) ?? "")
      : (fromUrl.password ?? ""),
    ssl,
    // A new connection checks the server unless it says otherwise.
    sslVerify: sslVerifyValue(input, fromUrl, ssl, true),
  });
}

/** Whether a change gives up SSL or the certificate check. The stored
 * password was entered under them, so it is not sent without. */
export function weakerProtection(
  current: Pick<ConnectionValues, "ssl" | "sslVerify">,
  next: Pick<ConnectionValues, "ssl" | "sslVerify">,
): boolean {
  return (current.ssl && !next.ssl) || (current.sslVerify && !next.sslVerify);
}

/** Whether two versions of a connection reach the database differently. What
 * was tested as one is not tested as the other. */
export function connectivityDiffers(left: Omit<ConnectionValues, "name">, right: Omit<ConnectionValues, "name">): boolean {
  return (["host", "port", "database", "username", "password", "ssl", "sslVerify"] as const).some((field) => left[field] !== right[field]);
}

export function resolveUpdateConnectionInput(
  input: Input,
  current: ConnectionValues,
): {
  values: ConnectionValues;
  connectivityChanged: boolean;
  endpointChanged: boolean;
  passwordFromStore: boolean;
  passwordReentryRequired: boolean;
} {
  const fromUrl = parsedUrl(input);
  // A saved check is given up by `sslVerify: false` alone. Not by a pasted
  // string: the ones providers hand out say `require`.
  const keepsCheck = current.sslVerify && !has(input, "sslVerify");
  const explicitPassword = stringField(input, "password", false);
  const passwordFromStore = !(
    (explicitPassword !== undefined && explicitPassword !== "") ||
    fromUrl.password
  );
  const password = passwordFromStore
    ? current.password
    : explicitPassword !== undefined && explicitPassword !== ""
      ? explicitPassword
      : fromUrl.password!;
  const ssl = sslValue(input, fromUrl, current.ssl);
  if (keepsCheck && !ssl) {
    throw new ConnectionInputError(
      "This connection checks the server's certificate, which needs SSL. Keep SSL, or send sslVerify: false too.",
    );
  }
  const values = requireValues({
    name: stringField(input, "name") ?? current.name,
    host: stringField(input, "host") ?? fromUrl.host?.trim() ?? current.host,
    // A string is a whole address: one without a port means the usual one,
    // on this server as on another.
    port: portValue(input, fromUrl, has(input, "url") ? USUAL_PORT : current.port),
    database:
      stringField(input, "database") ?? fromUrl.database?.trim() ?? current.database,
    username:
      stringField(input, "username") ?? fromUrl.username?.trim() ?? current.username,
    password,
    ssl,
    sslVerify: keepsCheck || sslVerifyValue(input, fromUrl, ssl, false),
  });
  const connectivityChanged = connectivityDiffers(values, current);
  const endpointChanged = !connectionEndpointsEqual(values, current);
  const passwordReentryRequired =
    passwordFromStore &&
    (endpointChanged || weakerProtection(current, values));
  return {
    values,
    connectivityChanged,
    endpointChanged,
    passwordFromStore,
    passwordReentryRequired,
  };
}
