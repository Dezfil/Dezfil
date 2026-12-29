/** What Dezfil cannot pass on to the database, and does not refuse: a string
 * that asks for it gets SSL and the certificate check, which stop the same
 * false server. */
export const CHANNEL_BINDING = "channel_binding=require";

/** Any case of the word counts: hearing the demand can only add protection. */
const asksChannelBinding = (name: string, value: string) =>
  name === "channel_binding" && value.toLowerCase() === "require";

/** Values whose omission requests no unsupported mandatory protection.
 * Empty values remain absent. All other nonempty values for these keys
 * are refused, except `CHANNEL_BINDING`; nothing in this inventory is
 * forwarded to libpq. The API
 * guide's Connections table lists every key, held by a test. */
export const IGNORED_VALUES: Record<string, readonly string[]> = {
  options: [],
  service: [],
  min_protocol_version: [],
  channel_binding: ["prefer", "disable"],
  ssl_min_protocol_version: [],
  ssl_max_protocol_version: [],
  gssencmode: ["prefer", "disable"],
  sslrootcert: [],
  sslcrl: [],
  sslcrldir: [],
  sslcert: [],
  sslkey: [],
  sslpassword: [],
  sslcertmode: ["allow"],
  require_auth: [],
  krbsrvname: [],
  gsslib: [],
  sslsni: ["1"],
  sslcompression: ["0", "1"],
  gssdelegation: ["0", "1"],
  sslnegotiation: ["postgres"],
  requiressl: ["0"],
  ssl: ["false"],
  scram_client_key: [],
  scram_server_key: [],
  oauth_issuer: [],
  oauth_client_id: [],
  oauth_client_secret: [],
  oauth_scope: [],
};

/** Whether a string asks for channel binding. `disputed` when it names the
 * parameter again with another value, an empty one included: libpq would
 * follow the last, which may ask for nothing. */
export function channelBinding(entries: Iterable<[string, string]>): "asked" | "disputed" | null {
  const values = [...entries].filter(([key]) => key.toLowerCase() === "channel_binding").map(([, value]) => value);
  const asked = values.filter((value) => asksChannelBinding("channel_binding", value));
  if (asked.length === 0) return null;
  return asked.length === values.length ? "asked" : "disputed";
}

/** Whether a text asks for channel binding, also one that is refused or not
 * finished. It hears more than the strings that are taken: where nothing
 * else can be read, the demand still holds the protection. */
export function demandsChannelBinding(text: string): boolean {
  const plain = text.replace(/%([0-9a-f]{2})/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16))).replace(/\\/g, "");
  // A URL is read without its line breaks and tabs, keywords with them.
  return [plain, plain.replace(/[\t\n\r]/g, "")]
    .some((one) => /(?:^|[^a-z0-9_])channel_binding\s*=\s*['"]?require(?![a-z0-9_-])/i.test(one));
}

/** Inspect occurrences in input order, before any last-value reduction.
 * requirepeer is deliberately absent: its peer-user check applies only to
 * Unix sockets, whereas the app always uses a guarded TCP address. */
export function unsupportedProtection(entries: Iterable<[string, string]>): string | undefined {
  for (const [key, value] of entries) {
    const name = key.toLowerCase();
    if (asksChannelBinding(name, value)) continue;
    if (value !== "" && Object.hasOwn(IGNORED_VALUES, name) && !IGNORED_VALUES[name].includes(value)) {
      return name;
    }
  }
}
