/**
 * Plain names: text reduced to what a SQL name and an old file system take.
 * Every name the product makes from text goes through here, so the same words
 * always make the same name.
 */

/** Latin letters that no decomposition takes apart into a plain letter and a
 * mark, as they are usually written without them. */
const WHOLE_LETTERS: Record<string, string> = {
  ß: "ss", ẞ: "SS", æ: "ae", Æ: "AE", œ: "oe", Œ: "OE", ø: "o", Ø: "O", ł: "l", Ł: "L",
  đ: "d", Đ: "D", ð: "d", Ð: "D", þ: "th", Þ: "TH", ħ: "h", Ħ: "H", ı: "i", ŧ: "t", Ŧ: "T", ŋ: "n", Ŋ: "N",
};
const WHOLE = new RegExp(`[${Object.keys(WHOLE_LETTERS).join("")}]`, "g");

/** Accents, dots and strokes off, and nothing else changed: "Übung" is
 * "Ubung" however its dots were stored, "Straße" is "Strasse". Letters of
 * other scripts stay as they are. */
export function plainLetters(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}+/gu, "").replace(WHOLE, (letter) => WHOLE_LETTERS[letter]);
}

/** Lower-case words of a to z and 0 to 9, joined: `zahlstellen_strasse`.
 * Empty when the text has no such letter or digit. */
export function plainName(text: string, joint = "_"): string {
  return (plainLetters(text).toLowerCase().match(/[a-z0-9]+/g) ?? []).join(joint);
}

/** Said of a text that no such name can be made from. Letters of other scripts
 * are letters too, so it says which ones count. */
export const NO_PLAIN_NAME = "The name needs a letter from a to z or a digit.";

/** What `plainName` made through version 0.13.0, when a letter that cannot be
 * taken apart was left out: "Straße" was `stra_e`. Datasets keep such names. */
export function earlierPlainName(text: string): string {
  return (text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().match(/[a-z0-9]+/g) ?? []).join("_");
}
