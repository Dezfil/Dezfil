import { describe, expect, it } from "vitest";
import type { Corner } from "@/lib/corners";
import type { ExportImageDefinition } from "@/lib/export/image-definition";
import { clearCredit, takenCorners } from "./picture-credit";

/** The credit and what stands in a corner already: the legend, and the title
 * in the one at the top left. */

const image = (more: Partial<ExportImageDefinition>) => ({ legend: { visible: true, corner: "bottom-left", size: "s" }, title: null, credit: { corner: "bottom-right", size: "m" }, ...more }) as ExportImageDefinition;
const legend = (corner: Corner, visible = true) => ({ visible, corner, size: "s" as const });
const title = { text: "Survey", size: "s" as const };

describe("the corners a credit cannot take", () => {
  it("is the legend's, while the image shows one", () => {
    expect(takenCorners(image({}), true)).toEqual({ "bottom-left": "The legend is in this corner" });
    expect(takenCorners(image({ legend: legend("bottom-left", false) }), true)).toEqual({});
    expect(takenCorners(image({}), false)).toEqual({});
  });

  it("is the top left while a title is typed", () => {
    expect(takenCorners(image({ title }), true)).toEqual({ "bottom-left": "The legend is in this corner", "top-left": "The title is in this corner" });
  });

  it("is said once where the legend and the title share a corner", () => {
    expect(takenCorners(image({ title, legend: legend("top-left") }), true)).toEqual({ "top-left": "The title is in this corner" });
  });
});

describe("a credit in a corner that is taken", () => {
  it("moves to the bottom right, or to the bottom left under a legend there", () => {
    expect(clearCredit(image({ title, credit: { corner: "top-left", size: "l" } }), true).credit).toEqual({ corner: "bottom-right", size: "l" });
    expect(clearCredit(image({ title, legend: legend("bottom-right"), credit: { corner: "top-left", size: "l" } }), true).credit).toEqual({ corner: "bottom-left", size: "l" });
    expect(clearCredit(image({ legend: legend("bottom-right") }), true).credit).toEqual({ corner: "bottom-left", size: "m" });
  });

  it("stays where it is while its corner is free, and the image with it", () => {
    const def = image({ title });
    expect(clearCredit(def, true)).toBe(def);
  });

  it("moves from its default corner too, which an image without a credit of its own uses", () => {
    expect(clearCredit(image({ legend: legend("bottom-right"), credit: undefined }), true).credit).toEqual({ corner: "bottom-left", size: "m" });
  });
});
