/** The line that says a save is on its way or done, or what became of an
 * import. A save that failed is no line: it stands as a card. */
export interface Whisper {
  owner: "rename" | "layout" | "recipe" | "import";
  text: string;
  /** Said while a save is out. */
  saving?: boolean;
}
