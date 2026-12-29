/**
 * How one field of a feature reads in the pop-up and in the hint under the
 * pointer. These are the places to read an exact value, so nothing is rounded
 * past the answer the page got, unlike the legend's short numbers.
 */

/** What an empty value shows. */
export const NO_VALUE = "—";

/** Words that make a field's number the name of something: nobody counts
 * with it, and a comma in it would be wrong. */
const NAMING_WORDS = new Set([
  "id", "uid", "gid", "fid", "oid", "pid", "osmid", "objectid", "featureid", "geoid",
  "code", "key", "schluessel", "schlüssel", "ref",
  "zip", "zipcode", "postcode", "postalcode", "postal", "plz",
  "year", "yr", "jahr", "date", "datum",
  "ags", "ars", "fips", "nuts", "isbn", "ean", "gtin",
  "phone", "tel", "telefon", "fax",
  "geohash", "quadkey",
]);

/** The index of a hexagon: the digit belongs to the word, and the tools
 * here call the whole field `cell`. */
const HEXAGON = /(?<![\p{L}\p{N}])h3(?!\p{N})|^cell$/iu;

/** A field's name in words: apart at every sign that is no letter or digit,
 * between letters and digits, and at the humps of camelCase. */
function words(field: string): string[] {
  return field
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")
    .replace(/(\p{L})(\p{N})/gu, "$1 $2")
    .replace(/(\p{N})(\p{L})/gu, "$1 $2")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** True when a field's numbers name something: an id, a code, a postcode, a
 * year, by the field's whole name or one word of it. The data itself does not
 * say which a number is. */
export function namesSomething(field: string): boolean {
  return HEXAGON.test(field) || words(field).some((word) => NAMING_WORDS.has(word));
}

/** A number with commas in a whole part of five digits or more. The digits
 * are the ones the answer had; what a browser spells with an exponent stays
 * so. */
function grouped(value: number): string {
  const spelled = String(value);
  const [, sign, whole, rest] = /^(-?)(\d+)(\.\d+)?$/.exec(spelled) ?? [];
  if (whole === undefined || whole.length < 5) return spelled;
  return `${sign}${whole.replace(/\B(?=(\d{3})+$)/g, ",")}${rest ?? ""}`;
}

/** Whether a field holds nothing for this feature. */
export function isEmptyValue(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === "string" && value.trim() === "");
}

/** One value as the card and the hint write it. */
export function fieldText(field: string, value: unknown): string {
  if (isEmptyValue(value)) return NO_VALUE;
  if (typeof value === "number" && !namesSomething(field)) return grouped(value);
  return String(value);
}
