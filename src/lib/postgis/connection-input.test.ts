import { describe, expect, it } from "vitest";
import {
  ASKED, MODE_NAMES, MODES_TOGETHER, NOT_ASKED, OWN_CHOICE_REFUSED, REFUSED, SAVED_AS, STRING_FORMS, STARTS, asks, outcomeOf, tableCases, withMode,
  type Entries, type Start, type StringForm, type TableCase,
} from "@/lib/test-support/connection-string-cases";
import { ConnectionInputError, connectionLeftOut, resolveCreateConnectionInput, resolveUpdateConnectionInput } from "./connection-input";
import { demandsChannelBinding } from "./protection-parameters";

const forms = Object.keys(STRING_FORMS) as StringForm[];
const saved = { name: "Prior", host: "prior.example.org", port: 5432, database: "prior", username: "prior", password: "stored-secret" };

function read(start: Start, input: Record<string, unknown>) {
  try {
    return start === "new"
      ? resolveCreateConnectionInput({ name: "City", ...input })
      : resolveUpdateConnectionInput(input, { ...saved, ...SAVED_AS[start] }).values;
  } catch (error) {
    if (!(error instanceof ConnectionInputError)) throw error;
    return error.message;
  }
}
const outcome = (read: ReturnType<typeof resolveCreateConnectionInput> | string) => (typeof read === "string" ? "x" : outcomeOf(read));

/** A URL's mode under a name Postgres does not know: heard where it asks for the most, else as if nothing were said. */
const misspelt = (form: StringForm, mode: string, name: string) => form === "URL" && name !== "sslmode" && !["", "verify-full"].includes(mode);
const withoutMode = (one: TableCase) =>
  one.asked ? one.outcome : tableCases(false).find((other) => other.mode === "" && other.own === one.own && other.start === one.start)!.outcome;

describe("what a connection string and the caller's own choice lead to", () => {
  it.each(forms)("holds the written table, as %s", (form) => {
    for (const [asked, spellings] of [[true, ASKED], [false, NOT_ASKED]] as const) {
      for (const one of tableCases(asked)) for (const binding of spellings) for (const name of one.mode ? MODE_NAMES : [""]) {
        const string = withMode(one.mode, binding, name);
        const url = STRING_FORMS[form](string);
        const answer = read(one.start, { url, ...one.own });
        expect(outcome(answer), JSON.stringify({ ...one, string })).toBe(misspelt(form, one.mode, name) ? withoutMode(one) : one.outcome);
        if (typeof answer === "string") continue;
        expect(answer).toMatchObject({ host: "pasted.example.org", port: 6543, database: "next", username: "pasted", password: "fixture-pasted-secret" });
        expect(connectionLeftOut({ url, ...one.own })).toEqual(asked ? ["channel_binding=require"] : []);
      }
    }
  });

  it.each(forms.flatMap((form) => MODES_TOGETHER.map((one) => ({ form, ...one }))))("reads $string as the mode it comes to, as $form", ({ form, string, row }) => {
    for (const one of tableCases(false).filter(({ mode }) => mode === row[form])) {
      expect(outcome(read(one.start, { url: STRING_FORMS[form](string), ...one.own })), JSON.stringify(one)).toBe(one.outcome);
    }
    // Beside channel binding nothing is left out for any of them, and a weaker one contradicts.
    const weaker = string.some(([, value]) => value === "disable");
    for (const start of STARTS) expect(outcome(read(start, { url: STRING_FORMS[form]([...string, ...ASKED[0]]) }))).toBe(weaker ? "x" : "V");
  });

  it.each(forms)("says why a request that turns a protection off is refused, as %s", (form) => {
    const refused = tableCases(true).filter((one) => ["", "require", "verify-full"].includes(one.mode) && one.outcome === "x");
    expect(refused).toHaveLength(3 * 5 * STARTS.length);
    for (const one of refused) {
      expect(read(one.start, { url: STRING_FORMS[form](withMode(one.mode, ASKED[0])), ...one.own })).toBe(OWN_CHOICE_REFUSED);
    }
  });

  it.each(forms)("refuses strings that contradict themselves, as %s", (form) => {
    for (const { string, says } of REFUSED) for (const start of STARTS) {
      expect(read(start, { url: STRING_FORMS[form](string) }), JSON.stringify(string)).toBe(says);
      expect(read(start, { url: STRING_FORMS[form](string), ssl: true, sslVerify: true })).toBe(says);
    }
  });

  // libpq reads on after a raw hash, so what stands behind one counts.
  it.each<[string, string]>([
    ["?application_name=a#b&channel_binding=require", "V"],
    ["?application_name=a#b&channel_binding=require&sslmode=require", "V"],
    ["?application_name=a#b&channel_binding=require&sslmode=disable", "x"],
    ["?channel_binding=require&application_name=a#b&channel_binding=prefer", "x"],
    ["?channel_binding=require#x", "x"],
    ["?sslmode=require&%63hannel_binding=%72equire", "V"],
    ["?sslmode=require&channel_bi\nnding=require", "V"],
    ["?sslmode=require&channel_binding=%20require", "x"],
  ])("reads a URL that ends in %s", (rest, expected) => {
    for (const start of STARTS) {
      expect(outcome(read(start, { url: `postgres://pasted:fixture-pasted-secret@pasted.example.org/next${rest}` }))).toBe(expected);
    }
  });

  it("reads a pasted psql command and quoted keywords the same", () => {
    const quoted = "host=pasted.example.org dbname=next user=pasted password=fixture-pasted-secret CHANNEL_BINDING='re\\quire' sslmode=\"require\"";
    expect(outcome(read("new", { url: quoted }))).toBe("V");
    expect(outcome(read("new", { url: `psql '${STRING_FORMS.URL([["sslmode", "require"], ["channel_binding", "require"]] as Entries)}'` }))).toBe("V");
  });
});

describe("whether a text asks for channel binding, also one that is refused", () => {
  const url = "postgres://pasted:fixture-pasted-secret@pasted.example.org/next";
  it.each([
    ...forms.flatMap((form) => [...ASKED, ...REFUSED.map(({ string }) => string).filter(asks)].map((string) => STRING_FORMS[form](string))),
    `${url}?channel_binding=require#x`,
    `${url}?%63hannel_binding=%72equire&sslmode=disable`,
    `${url}?channel_bi\nnding=require&sslmode=disable`,
    // Not finished, or no address Dezfil takes.
    `psql '${url}?channel_binding=require&sslmode=disable`,
    "postgres://pasted@pasted.example.org:notaport/next?channel_binding=require",
    "postgres://?channel_binding=require",
    "host=pasted.example.org password='open channel_binding=require",
    "dbname=next CHANNEL_BINDING = 're\\quire' sslmode=disable",
  ])("hears it in %j", (text) => expect(demandsChannelBinding(text)).toBe(true));

  it.each([
    "", url, `${url}?channel_binding=`, `${url}?channel_binding=requir`, `${url}?channel_binding=required`, `${url}?channel_binding=prefer&gssencmode=require`,
    `${url}?my_channel_binding=require`, "host=pasted.example.org channel_binding=disable sslmode=require",
  ])("does not in %j", (text) => expect(demandsChannelBinding(text)).toBe(false));
});
