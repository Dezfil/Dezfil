import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { BasemapOfflineNotice } from "./BasemapOfflineNotice";

/** The one line over a map whose basemap, or a part of it, is not there. */
const html = (props: Partial<Parameters<typeof BasemapOfflineNotice>[0]>) =>
  renderToStaticMarkup(<BasemapOfflineNotice failed={false} customBasemap={false} {...props} />).replaceAll("&#x27;", "'");

it.each([
  ["no satellite image at all", { imagery: "all" as const }, "Satellite images could not be loaded"],
  ["a part of the satellite images", { imagery: "some" as const }, "Some satellite images could not be loaded"],
  ["a basemap that did not load", { failed: true, imagery: "all" as const }, "The basemap did not load · showing the data only"],
  ["a map's own basemap that did not load", { failed: true, customBasemap: true }, "This map’s basemap did not load · showing the data only"],
])("names %s", (_, props, words) => {
  expect(html(props)).toMatch(/^<div role="status"><div[^>]*>/);
  expect(html(props).replace(/<[^>]*>/g, "")).toBe(words);
});

it("has its place for a screen reader before there is anything to say", () => {
  expect(html({})).toBe('<div role="status"></div>');
});
