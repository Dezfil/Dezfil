/** What a drawn shape is called, by the kind its dataset keeps. */
export const SHAPE_KIND_NAMES: Readonly<Record<string, string>> = {
  point: "Point",
  line: "Line",
  polygon: "Polygon",
  rectangle: "Rectangle",
  circle: "Circle",
  freehand: "Freehand shape",
};
