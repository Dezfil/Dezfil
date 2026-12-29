import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { PreviewRefusalPlate } from "./PreviewRefusalPlate";
import { TablePreviewMap } from "./TablePreviewMap";

vi.mock("./map/FeaturePreviewMap", () => ({ FeaturePreviewMap: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

it("states its sentence with a mark, and offers nothing to press", () => {
  const html = renderToStaticMarkup(<PreviewRefusalPlate reason="Too many features to draw." />);
  expect(html).toContain("data-preview-refusal");
  expect(html).toContain("<svg");
  expect(html).toContain("<span>Too many features to draw.</span>");
  expect(html).not.toContain("<button");
});

it("a table without geometry says so on its map at once, without a button and without reading features", () => {
  const html = renderToStaticMarkup(<TablePreviewMap name="stops" crsAssumed={false} hasGeometry={false} />);
  expect(html).toContain("<span>This table has no geometry yet.</span>");
  expect(html).not.toContain("<button");
  expect(html).not.toContain("Reading features");
  expect(renderToStaticMarkup(<TablePreviewMap name="stops" crsAssumed={false} hasGeometry />)).toContain("Reading features");
});
