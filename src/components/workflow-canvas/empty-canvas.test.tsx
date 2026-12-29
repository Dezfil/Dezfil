import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EmptyCanvas } from "./EmptyCanvas";
import { ViewOnly } from "./view-only";

describe("a workflow with nothing on it", () => {
  const empty = (viewOnly: boolean) => renderToStaticMarkup(<ViewOnly value={viewOnly}><EmptyCanvas /></ViewOnly>).replace(/<[^>]*>/g, "|");

  it("says how to begin to whoever may add to it, and only that it is empty to a Viewer", () => {
    expect(empty(false)).toBe("||No nodes yet|Drag a table from Sources onto the canvas, then a tool from Tools.|");
    expect(empty(true)).toBe("||No nodes yet|This workflow is empty.|");
  });
});
