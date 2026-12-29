import { readApiError } from "../../api";

/** What went wrong, for the card over the map. */
export interface FailureWords {
  title: string;
  text: string;
}

/** What a map's write changes, as a sentence names it. */
const MAP_PARTS: Record<string, string> = {
  name: "the map’s name is", basemap: "the basemap is", customBasemap: "the basemap is", basemapLayers: "the basemap is",
  legendCorner: "the legend is", legendOrder: "the legend is", layerOrder: "the layer order is", timeline: "the timeline is",
  widgets: "the widgets are", widgetsPublished: "the widgets are",
};
const ANY_PART = "your change is";
/** The part of the map that goes back when a write of it is refused. */
export function mapPart(body: Record<string, unknown>): string {
  const parts = [...new Set(Object.keys(body).map((key) => MAP_PARTS[key]))];
  return parts.length === 1 && parts[0] ? parts[0] : ANY_PART;
}

/** At the start of a sentence. A layer's name stays as somebody wrote it. */
const opening = (part: string) => (part === ANY_PART || Object.values(MAP_PARTS).includes(part) ? part.charAt(0).toUpperCase() + part.slice(1) : part);
const ended = (words: string) => (/[.!?…]["”’)]?$/.test(words) ? words : `${words}.`);

/** The server's own reason; that it had a problem, when that is all there is
 * to say. */
export async function refusalReason(response: Response): Promise<string | null> {
  return response.status >= 500 ? null : ended(await readApiError(response));
}

/** A save the server answered with no: why, and that the page shows what is
 * stored again. `part` says what went back, with its verb: "Collisions is". */
export async function refusedSave(response: Response, part: string): Promise<FailureWords> {
  const reason = await refusalReason(response);
  const back = part.endsWith(" are") ? "back as they were before" : "back as it was before";
  return {
    title: "Couldn’t save your last change",
    text: reason ? `${reason} ${opening(part)} ${back}.` : `The server had a problem, so ${part} ${back}.`,
  };
}

/** An act on a layer that the server refused, which changed nothing. */
export async function refusedAct(response: Response, title: string): Promise<FailureWords> {
  return { title, text: (await refusalReason(response)) ?? "The server had a problem. Try again." };
}
