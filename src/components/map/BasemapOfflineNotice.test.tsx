import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { BasemapOfflineNotice } from "./BasemapOfflineNotice";

/** The one line over a map whose basemap, or a part of it, is not there. */
const says = (props: Partial<Parameters<typeof BasemapOfflineNotice>[0]>) =>
  renderToStaticMarkup(<BasemapOfflineNotice customBasemap={false} {...props} />).replace(/<[^>]*>/g, "").replaceAll("&#x27;", "'");

it.each([
  ["no satellite image at all", { imagery: "all" as const }, "Satellite images could not be loaded"],
  ["a part of the satellite images", { imagery: "some" as const }, "Some satellite images could not be loaded"],
  ["a basemap that did not load", { imagery: null }, "basemap offline · data only"],
  ["a map's own basemap that did not load", { customBasemap: true }, "this map's basemap didn't load · data only"],
])("names %s", (_, props, words) => expect(says(props)).toBe(words));
