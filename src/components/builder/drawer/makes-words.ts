import { formatCount } from "../../api";
import { geometryKindWord } from "../../geometry-class";
import type { DryRunPreview } from "./use-dry-run";

/** What a tool or a workflow's step would make, as a sentence in pieces; the numbers stand out. */
export interface MakesPiece {
  text: string;
  strong?: true;
}

const counted = (n: number, one: string, many: string): MakesPiece => ({ text: `${formatCount(n)} ${n === 1 ? one : many}`, strong: true });
const rows = (n: number) => counted(n, "row", "rows");

function shapes(n: number, geometryType: string | null): MakesPiece {
  switch (geometryKindWord(geometryType)) {
    case "Points": return counted(n, "point", "points");
    case "Lines": return counted(n, "line", "lines");
    case "Polygons": return counted(n, "polygon", "polygons");
    // Of several kinds, or of one nobody recorded.
    default: return counted(n, "shape", "shapes");
  }
}

export function makesWords(made: Omit<DryRunPreview, "warnings">): MakesPiece[] {
  if (made.geometry === "none") {
    return made.rowCount === 0 ? [{ text: "Makes an empty table" }] : [{ text: "Makes a table with " }, rows(made.rowCount)];
  }
  // The most there can be. How many rows go without a shape is not known.
  if (made.counts === "declared") {
    return made.shapeCount === 0 ? [{ text: "Makes no shapes" }] : [{ text: "Makes up to " }, shapes(made.shapeCount, made.geometryType)];
  }
  const without = made.rowCount - made.shapeCount;
  if (made.shapeCount === 0) {
    return without === 0 ? [{ text: "Makes no shapes" }] : [{ text: "Makes no shapes, only " }, rows(without), { text: " without one" }];
  }
  return [
    { text: "Makes " },
    shapes(made.shapeCount, made.geometryType),
    ...(without === 0 ? [] : [{ text: " and " }, rows(without), { text: " without a shape" }]),
  ];
}
