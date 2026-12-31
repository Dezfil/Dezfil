import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SuccessFace, type RunSuccess } from "./SuccessFace";

const made: RunSuccess = {
  tool: "Buffer", table: "stations_buffer", rows: 3, geometryType: "POLYGON", spatial: true,
  layerName: "Stations (Buffer)", notice: "“Stations (Buffer)” is on the map, reading “stations_buffer”.", warnings: [], end: null,
};
const draw = (over: Partial<RunSuccess> = {}) =>
  renderToStaticMarkup(<SuccessFace made={{ ...made, ...over }} onRunAnother={() => {}} onDone={() => {}} />);
const words = (html: string) => html.replace(/<[^>]+>/g, "");

describe("what a finished run shows", () => {
  it("is the layer and where it reads, and no failure", () => {
    const html = draw();
    expect(words(html)).toContain("Stations (Buffer)reading stations_buffer · 3 rows · Polygons");
    expect(html).toContain("data-run-notice");
    expect(html).not.toContain("data-run-end");
    expect(html).not.toContain("data-run-warning");
  });

  it("counts one row as one", () => {
    expect(words(draw({ rows: 1 }))).toContain("stations_buffer · 1 row · Polygons");
    expect(words(draw({ rows: 1204 }))).toContain("stations_buffer · 1,204 rows · Polygons");
  });

  it("says the warning the run was started under, word for word", () => {
    const warning = "Measurements may be off. “stations” came without a coordinate system, so WGS 84 was assumed.";
    expect(draw({ warnings: [warning] })).toMatch(new RegExp(`data-run-warning[^>]*>${warning}</p>`));
  });

  it("names the dataset that was made when its layer was refused, in red, with the reason closed", () => {
    const html = draw({ layerName: null, notice: null, end: { kind: "not_added", table: "stations_buffer", detail: "This item has changed." } });
    expect(html).toContain("<em>stations_buffer</em>");
    expect(words(html)).toContain("Buffer made the dataset stations_buffer, but it could not be added to this map. You find it in Data.");
    expect(html).toMatch(/data-run-end="not_added"[^>]*data-tone="danger"/);
    expect(html).toMatch(/<details[^>]*>.*This item has changed\./);
    expect(html).not.toContain("data-run-notice");
  });

  it("claims nothing about a dataset it could not read, in amber", () => {
    const html = draw({ rows: null, geometryType: null, spatial: null, layerName: null, notice: null, end: { kind: "unknown", table: "stations_buffer" } });
    expect(html).toMatch(/data-run-end="unknown"[^>]*data-tone="warn"/);
    expect(words(html)).toContain("It is not known whether it is on this map. Reload the page to see.");
    expect(words(html)).not.toMatch(/rows|geometry/i);
  });
});
