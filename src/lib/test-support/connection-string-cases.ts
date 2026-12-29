/**
 * What a connection string and the caller's own choice beside it lead to:
 * the string's `sslmode` and `channel_binding`, `ssl` and `sslVerify` sent
 * with it, and what is saved already. Written out by hand, never worked out
 * from the reader, and held to the reader, the API, the agents' tool and the
 * form alike, which must not differ.
 *
 * One letter for each start, in the order of `STARTS`: V for SSL with the
 * server's certificate checked, S for SSL alone, - for SSL not required, and
 * x for a refusal.
 */
export const STARTS = ["new", "without SSL", "SSL alone", "checked"] as const;
export type Start = (typeof STARTS)[number];
export type Outcome = "V" | "S" | "-" | "x";

export const SAVED_AS: Record<Exclude<Start, "new">, { ssl: boolean; sslVerify: boolean }> = {
  "without SSL": { ssl: false, sslVerify: false },
  "SSL alone": { ssl: true, sslVerify: false },
  checked: { ssl: true, sslVerify: true },
};

export const OWN_CHOICES = [
  {},
  { ssl: true },
  { sslVerify: true },
  { ssl: true, sslVerify: true },
  { ssl: false },
  { sslVerify: false },
  { ssl: true, sslVerify: false },
  { ssl: false, sslVerify: false },
  { ssl: false, sslVerify: true },
] as const;

type Row = readonly [string, string, string, string, string, string, string, string, string];

/** Columns as in `OWN_CHOICES`. */
const WITHOUT_BINDING: Record<string, Row> = {
  "":            ["V-SV", "VSSV", "VxVV", "VVVV", "---x", "S-SS", "SSSS", "----", "xxxx"],
  "verify-full": ["VVVV", "VVVV", "VVVV", "VVVV", "---x", "SSSS", "SSSS", "----", "xxxx"],
  require:       ["SSSV", "SSSV", "VVVV", "VVVV", "---x", "SSSS", "SSSS", "----", "xxxx"],
  prefer:        ["---x", "VSSV", "xxxx", "VVVV", "---x", "----", "SSSS", "----", "xxxx"],
  allow:         ["---x", "VSSV", "xxxx", "VVVV", "---x", "----", "SSSS", "----", "xxxx"],
  disable:       ["---x", "VSSV", "xxxx", "VVVV", "---x", "----", "SSSS", "----", "xxxx"],
};
const WITH_BINDING: Record<string, Row> = {
  "":            ["VVVV", "VVVV", "VVVV", "VVVV", "xxxx", "xxxx", "xxxx", "xxxx", "xxxx"],
  "verify-full": ["VVVV", "VVVV", "VVVV", "VVVV", "xxxx", "xxxx", "xxxx", "xxxx", "xxxx"],
  require:       ["VVVV", "VVVV", "VVVV", "VVVV", "xxxx", "xxxx", "xxxx", "xxxx", "xxxx"],
  prefer:        ["xxxx", "xxxx", "xxxx", "xxxx", "xxxx", "xxxx", "xxxx", "xxxx", "xxxx"],
  allow:         ["xxxx", "xxxx", "xxxx", "xxxx", "xxxx", "xxxx", "xxxx", "xxxx", "xxxx"],
  disable:       ["xxxx", "xxxx", "xxxx", "xxxx", "xxxx", "xxxx", "xxxx", "xxxx", "xxxx"],
};

export type Entries = readonly (readonly [string, string])[];

/** The ways to ask for channel binding, and to say nothing by it. */
export const ASKED: Entries[] = [
  [["channel_binding", "require"]],
  [["channel_binding", "require"], ["channel_binding", "require"]],
  [["CHANNEL_BINDING", "require"]],
  [["Channel_Binding", "REQUIRE"], ["channel_binding", "require"]],
];
export const NOT_ASKED: Entries[] = [[], [["channel_binding", "prefer"]], [["channel_binding", "disable"]], [["Channel_Binding", ""]]];

/** Several modes, or an empty one, and the table's row they come to in each
 * form. An empty mode is none, and does not make one that Postgres does not
 * know in a URL count for less. Among keywords every spelling is the same. */
export const MODES_TOGETHER: { string: Entries; row: Record<"URL" | "keywords", string> }[] = [
  { string: [["sslmode", ""]], row: { URL: "", keywords: "" } },
  { string: [["SSLMODE", "require"], ["sslmode", ""]], row: { URL: "", keywords: "require" } },
  { string: [["sslmode", ""], ["SslMode", "disable"]], row: { URL: "", keywords: "disable" } },
  { string: [["sslmode", ""], ["SSLMODE", "verify-full"]], row: { URL: "verify-full", keywords: "verify-full" } },
  { string: [["SSLMODE", ""], ["sslmode", "require"], ["sslmode", ""]], row: { URL: "require", keywords: "require" } },
  { string: [["SSLMODE", "require"], ["sslmode", "require"]], row: { URL: "require", keywords: "require" } },
];

const TWO_VALUES = "This connection string gives channel_binding two different values. Keep one.";
const NOT_A_VALUE = "This connection string uses the unsupported protection parameter channel_binding; Dezfil supports connection fields, SSL and the certificate check.";
const CONTRADICTION = "This connection string contradicts itself: channel_binding=require asks for a protected connection, and its sslmode does not require SSL. Use sslmode=verify-full, or take channel_binding=require out.";
const NOT_A_MODE = "This URL uses an unsupported or conflicting SSL mode; use verify-full for SSL with the server's certificate checked, require for SSL alone, or prefer, disable or allow for SSL not required.";
/** Said when a request turns off what its string asks for. */
export const OWN_CHOICE_REFUSED = "The connection string asks for a protected connection with channel_binding=require, so SSL and the certificate check stay on. Leave ssl and sslVerify out, or take channel_binding=require out of the string.";

/** Strings that are refused whatever is sent beside them. */
export const REFUSED: { string: Entries; says: string }[] = [
  ...(["prefer", "disable", ""].flatMap((other) => [
    { string: [["channel_binding", "require"], ["channel_binding", other]], says: TWO_VALUES },
    { string: [["CHANNEL_BINDING", other], ["channel_binding", "REQUIRE"]], says: TWO_VALUES },
  ] satisfies { string: Entries; says: string }[])),
  { string: [["channel_binding", "require"], ["channel_binding", "surprise"]], says: NOT_A_VALUE },
  { string: [["channel_binding", "PREFER"]], says: NOT_A_VALUE },
  { string: [["sslmode", "disable"], ["channel_binding", "require"]], says: CONTRADICTION },
  { string: [["channel_binding", "require"], ["sslmode", "Allow"]], says: CONTRADICTION },
  { string: [["channel_binding", "require"], ["sslmode", "prefer"], ["sslmode", "prefer"]], says: CONTRADICTION },
  { string: [["channel_binding", "require"], ["SSLMODE", "disable"]], says: CONTRADICTION },
  { string: [["channel_binding", "require"], ["sslmode", "require"], ["SslMode", "disable"]], says: NOT_A_MODE },
  { string: [["channel_binding", "require"], ["sslmode", "verify-ca"]], says: NOT_A_MODE },
  { string: [["channel_binding", "require"], ["SSLMODE", "verify-ca"]], says: NOT_A_MODE },
  { string: [["channel_binding", "require"], ["sslmode", "require"], ["SSLMODE", "verify-full"]], says: NOT_A_MODE },
  { string: [["SSLMODE", "verify-ca"]], says: NOT_A_MODE },
  { string: [["SslMode", "require"], ["sslmode", "verify-full"]], says: NOT_A_MODE },
  { string: [["channel_binding", "require"], ["sslmode", "require"], ["sslmode", "disable"]], says: NOT_A_MODE },
];

/** In every message, answer and log these must be missing. */
export const SECRETS = ["fixture-pasted-secret", "pasted.example.org"];

export const STRING_FORMS = {
  URL: (entries: Entries) =>
    `postgres://pasted:fixture-pasted-secret@pasted.example.org:6543/next?${entries.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join("&")}`,
  keywords: (entries: Entries) =>
    `host=pasted.example.org port=6543 dbname=next user=pasted password=fixture-pasted-secret ${entries.map(([key, value]) => `${key}='${value}'`).join(" ")}`,
};
export type StringForm = keyof typeof STRING_FORMS;

export interface TableCase {
  asked: boolean;
  mode: string;
  own: { ssl?: boolean; sslVerify?: boolean };
  start: Start;
  outcome: Outcome;
}

/** Every cell of the table, for strings that ask for channel binding or not. */
export function tableCases(asked: boolean): TableCase[] {
  return Object.entries(asked ? WITH_BINDING : WITHOUT_BINDING).flatMap(([mode, row]) =>
    row.flatMap((cell, own) => STARTS.map((start, at) => ({ asked, mode, own: OWN_CHOICES[own], start, outcome: cell[at] as Outcome }))));
}

/** The mode's name as it may be written. The table holds for each, but in a
 * URL only the first one can ask for less than the certificate check. */
export const MODE_NAMES = ["sslmode", "SSLMODE", "SslMode"] as const;
export const withMode = (mode: string, binding: Entries, name: string = MODE_NAMES[0]): Entries => (mode ? [[name, mode], ...binding] : binding);
/** Whether a string asks for channel binding, among whatever else it says. */
export const asks = (string: Entries) => string.some(([key, value]) => key.toLowerCase() === "channel_binding" && value.toLowerCase() === "require");
export const outcomeOf = (values: { ssl: boolean; sslVerify: boolean }): Outcome => (values.sslVerify ? "V" : values.ssl ? "S" : "-");
