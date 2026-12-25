import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Layer } from "@/lib/metadata/maps";
import { FilterSection } from "../builder/FilterSection";
import { TimelineBar } from "./TimelineBar";

/** Taking the timeline off the map is said the same way at both places that
 * do it, and it says that the timeline goes: "Show on map timeline" is the
 * way back. */

const strip = (onClose?: () => void) =>
  renderToStaticMarkup(
    <TimelineBar title="seen" extent={[0, 100]} bins={[1, 2]} window={[null, null]} speed={1}
      onWindow={() => {}} onSettle={() => {}} onClose={onClose} />,
  );
const row = (docked: boolean) =>
  renderToStaticMarkup(
    <FilterSection
      layer={{ id: "L", viz: { type: "points" }, filters: [{ field: "seen", kind: "timerange", min: null, max: null }] } as unknown as Layer}
      fields={[]} onFilters={async () => true} onDock={() => {}} onUndock={() => {}}
      timeline={docked ? { layerId: "L", field: "seen", speed: 1 } : null} />,
  );

describe("the words that take the timeline off the map", () => {
  it("are the same on the strip's x and on the filter's row", () => {
    expect(strip(() => {})).toContain('aria-label="Hide timeline" data-hint="Hide timeline"');
    expect(row(true)).toContain('aria-label="Hide timeline"');
    expect(row(false)).toContain('aria-label="Show on map timeline"');
  });

  it("are not on a strip that stays, as a reader's does", () => {
    expect(strip()).not.toContain("Hide timeline");
  });
});
