/** What a signed-in person reads while published maps are paused: a sentence
 * after the words that never change, and where to go from it, if anywhere. */
export interface PublishedPause {
  readonly sentence: string;
  readonly link: { readonly label: string; readonly href: string } | null;
}

/** The first words wherever the pause is explained. */
export const PAUSE_LEAD = "Published maps are paused.";
