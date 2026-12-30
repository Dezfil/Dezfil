import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ExportImageDefinition } from "@/lib/export/image-definition";
import type { MapWidget } from "@/lib/widgets";
import { ExportOptionsRail } from "./ExportOptionsRail";

/**
 * Every row of XS, S, M and L in the image export says what it sizes: to the
 * eye by the words before it, to a screen reader by the row's own name, and
 * to neither twice.
 */
const DEF = {
  size: { width: 1920, height: 1440 }, title: { text: "Harbour", size: "m" }, legend: { visible: true, corner: "bottom-left", size: "s" },
  widgets: ["w"], widgetSize: "l", credit: { corner: "bottom-right", size: "xs" }, basemapLayers: {},
} as unknown as ExportImageDefinition;

function rail(def: Partial<ExportImageDefinition> = {}, { legendPresent = true, widgets = [{ id: "w", title: "Berths" }] as MapWidget[], mapStepReasons = {} } = {}) {
  return renderToStaticMarkup(
    <ExportOptionsRail def={{ ...DEF, ...def }} setDef={() => {}} aspect="classic" onAspect={() => {}} onWidth={() => {}} onLegendCorner={(d) => d}
      aspectLabel="4:3" mapStep="m" onMapStep={() => {}} mapStepReasons={mapStepReasons} legendPresent={legendPresent} widgets={widgets} basemapKind="vector" />,
  );
}
/** Each row of sizes: the words before it, its name, and the step it stands on. */
const rows = (html: string) => [...html.matchAll(/<p class="[^"]*" aria-hidden="true">([^<]*)<\/p><div role="radiogroup" aria-label="([^"]*)"[^>]*>(.*?)<\/div>/g)]
  .map(([, seen, heard, steps]) => [seen, heard, /aria-checked="true"[^>]*>([A-Z]+)</.exec(steps)?.[1]]);
const NAMES = ["Title size", "Legend size", "Widget size", "Label and symbol size", "Credit size"];

describe("the rows of sizes in the image export", () => {
  it("each have their name before them, and carry it", () => {
    expect(rows(rail())).toEqual([
      ["Title size", "Title size", "M"], ["Legend size", "Legend size", "S"], ["Widget size", "Widget size", "L"],
      ["Label and symbol size", "Basemap label and symbol size", "M"], ["Credit size", "Credit size", "XS"],
    ]);
  });

  it("say each name once", () => {
    const html = rail(), heard = html.replace(/<p class="[^"]*" aria-hidden="true">[^<]*<\/p>/g, "");
    for (const name of NAMES) {
      const of = new RegExp(name, "gi");
      expect([html.replace(/ aria-label="[^"]*"/g, "").match(of)?.length, heard.match(of)?.length], name).toEqual([1, 1]);
    }
  });

  it("are there for what the image has", () => {
    expect(rows(rail({ title: null, widgets: [] }, { legendPresent: false, widgets: [] })).map(([seen]) => seen)).toEqual(["Label and symbol size", "Credit size"]);
  });

  it("say why a step of the basemap's cannot be picked", () => {
    const html = rail({}, { mapStepReasons: { xs: "Too far in at this size" } });
    expect(html).toMatch(/aria-describedby="([^"]*)" disabled=""[^>]*>XS<span id="\1" hidden="">Too far in at this size<\/span>/);
    expect(rows(html)[3].slice(0, 2)).toEqual(["Label and symbol size", "Basemap label and symbol size"]);
  });
});
