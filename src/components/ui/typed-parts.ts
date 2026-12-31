import { useMemo, useSyncExternalStore } from "react";
import { typedSinceEntered, watchTyping } from "./take-back";

/**
 * What is typed on the page and not sent, in the fields that save when they
 * are left. Such a field knows only its own text; the page that goes on with a
 * newer version of its document asks here what stands typed, and whether
 * somebody else has changed the same part of it meanwhile.
 */
export interface TypedPart {
  /** The part of the page's document it changes; null where it changes none. */
  part: string | null;
  /** What the field is called. */
  label: string;
  text: string;
}

/** A setting of a map's layer, by where the layer stores it: `legendTitle`,
 * `viz.cellKm`. The map's own are named by the setting alone. */
export const layerPart = (layerId: string, path: string) => `${layerId}/${path}`;

const LEFT = "[data-on-leave]";
type Field = HTMLInputElement | HTMLTextAreaElement;

/** A text that cannot be saved as it is stands in its field after that was
 * left, and so does one that is saved with another field: it is still typed. */
const stands = (field: Field) => typedSinceEntered(field) || field.getAttribute("aria-invalid") === "true" || field.getAttribute("data-typed") !== null;

export function typedParts(): TypedPart[] {
  if (typeof document === "undefined") return [];
  return [...document.querySelectorAll<Field>(LEFT)].filter(stands).map((field) => ({
    part: field.getAttribute("data-part"), label: field.getAttribute("aria-label") ?? "", text: field.value,
  }));
}

const NOTHING = "[]";
const none = () => NOTHING;
/** The same as it changes, while it is asked for. */
export function useTypedParts(wanted: boolean): TypedPart[] {
  const now = useSyncExternalStore(watchTyping, wanted ? () => JSON.stringify(typedParts()) : none, none);
  return useMemo(() => JSON.parse(now) as TypedPart[], [now]);
}
