import type { GeometryKind } from "../render-data";
import { VizPathIcon, VizPolygonIcon, VizPointsIcon } from "../../ui/icons";
import { typeWords } from "./section-words";

/** The geometry tile draws the features as they are; its face follows the
 * layer's geometry family (Point/Path/Polygon, one tile). */
export function geometryTile(kind: GeometryKind): {
  label: string;
  icon: React.ReactNode;
} {
  const label = typeWords("points", kind);
  if (kind === "line") return { label, icon: <VizPathIcon /> };
  if (kind === "polygon") return { label, icon: <VizPolygonIcon /> };
  return { label, icon: <VizPointsIcon /> };
}
