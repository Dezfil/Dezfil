/** What a person calls a kind of thing. The API, addresses and stored data
 * call a table a dataset; on a screen and in a sentence it is a table. */
export const kindWord = <K extends string>(kind: K) => (kind === "dataset" ? "table" : kind) as K extends "dataset" ? "table" : K;

/** What is typed into a search for a tool, in the words that stand on it:
 * somebody may ask for a table as a dataset. */
export const asSearched = (typed: string): string => typed.trim().toLowerCase().replace(/\bdataset/g, "table");
