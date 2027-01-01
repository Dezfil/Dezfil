import { inOneBreath } from "../document-states/named";

/** What the card beside the map's name says to the person who previews it. */
export interface PreviewFacts {
  /** The page under the preview holds changes that are not stored. */
  unsaved: boolean;
  /** Layers that the person who looks may not read, by name; null while
   * there is no map to say it of. */
  missing: readonly string[] | null;
}

/** Said of what readers get, while something on the page is not stored. */
export const UNSAVED_NOT_IN_IT = "Your unsaved changes are not in it.";

export function previewWords({ unsaved, missing }: PreviewFacts): string {
  const many = missing !== null && missing.length > 1;
  const parts = [
    unsaved && UNSAVED_NOT_IN_IT,
    missing?.length && `${inOneBreath(missing)} ${many ? "are" : "is"} not available to you, so ${many ? "they are" : "it is"} missing here. Readers may see ${many ? "them" : "it"}.`,
  ].filter(Boolean);
  if (parts.length === 0 && missing) parts.push("This is what readers see.");
  return ["Preview.", ...parts].join(" ");
}

/** What stands where the map is out of reach by now, as for any map that a
 * person cannot open. */
export const PREVIEW_GONE = { title: "Map not found", line: "It was deleted, or it is no longer shared with you." };

/** What stands in place of a preview that broke, over a button that builds it
 * anew. It is no fault of the map's readers' page, nor of the server. */
export const PREVIEW_BROKEN = "Preview stopped working";
