import { CHANNEL_BINDING } from "@/lib/postgis/protection-parameters";

/** Under the URL, when it asks for what Dezfil cannot use. */
export const LEFT_OUT_NOTICE =
  `Dezfil can’t use ${CHANNEL_BINDING} and left it out. The server’s certificate is checked instead.`;

/** Under the certificate check. */
export const CHECK_NOTE =
  "Makes sure this is your server before the password is sent. Turn it off only if the server's certificate is self-signed or from your provider's own authority.";

/** Under the two switches while such a URL stands in the field. */
export const LOCKED_BY_URL = "On, because this URL asks for a protected connection.";

/** SSL and the certificate check, which is a part of it. */
export interface Switches { ssl: boolean; sslVerify: boolean }

/** The switches after a pasted string that says this of SSL. One that says
 * nothing leaves them as the person has them: it lowers nothing that is on,
 * and what an earlier string turned off goes with that string. `own` is how
 * the person had them before any string did. */
export function switchesAfter(said: Partial<Switches>, now: Switches, own: Switches): Switches {
  return said.ssl === undefined
    ? { ssl: now.ssl || own.ssl, sslVerify: now.sslVerify || own.sslVerify }
    : { ssl: said.ssl, sslVerify: said.ssl && Boolean(said.sslVerify) };
}

/** The fields a connection cannot do without, in the form's order, each with
 * what is said at it while it is empty. */
const NEEDED = {
  name: "Give the connection a name.",
  host: "Enter the host.",
  database: "Enter the database.",
  username: "Enter the username.",
  password: "Enter the password.",
} as const;

export type NeededField = keyof typeof NEEDED;
export type MissingFields = Partial<Record<NeededField, string>>;

/** Everything that is missing, at once. A saved connection has a password, so
 * an empty one there keeps it. */
export function missingFields(mode: "add" | "edit", fields: Record<NeededField, string>): MissingFields {
  const missing: MissingFields = {};
  for (const field of Object.keys(NEEDED) as NeededField[]) {
    if (field === "password" ? mode === "add" && !fields.password : !fields[field].trim()) {
      missing[field] = NEEDED[field];
    }
  }
  return missing;
}

/** The marks that stay once these fields have something in them. */
export function stillMissing(missing: MissingFields, filled: readonly string[]): MissingFields {
  return Object.fromEntries(Object.entries(missing).filter(([field]) => !filled.includes(field)));
}
