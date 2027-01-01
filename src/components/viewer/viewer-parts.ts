import type { ComponentProps, ReactNode } from "react";
import type { Corner } from "@/lib/corners";
import type { NamedStyle } from "../map/LegendPanel";
import type { WidgetRail } from "../widgets/WidgetRail";

/** What a reader is told while a layer is made ready on the server. How that
 * is done is nothing to them: the map is not all there yet. */
export const PREPARING = "Loading the map…";

/**
 * What a published page is made of besides its map, handed to whichever
 * layout places it. The page keeps the data and the reader's state (the
 * filters, the time window, the theme and the basemap), so a layout can
 * come and go without losing any of it.
 */
export interface ViewerParts {
  name: string;
  /** What a preview of the page says beside the name. A published page has
   * nothing there. */
  card?: ReactNode;
  /** A layer is still being made ready: the page says so beside the name. */
  preparing: boolean;
  /** What went wrong: a fit that could not be worked out, and the layers
   * that cannot be drawn. */
  troubles: ReactNode;
  /** The map's control stack, and how many buttons stand in it. */
  controls: ReactNode;
  buttons: number;
  /** The widget cards; null on a map with none. */
  rail: Omit<ComponentProps<typeof WidgetRail>, "widgetsOnlyRef" | "children"> | null;
  /** How a selection is doing: refused, being applied, not applied. */
  notices: ReactNode;
  /** The time strip; null on a map with none. */
  timeline: ReactNode;
  legendLayers: NamedStyle[];
  /** Where the author put the legend. */
  legendCorner: Corner;
  /** The basemap's credit, and who made the page. */
  credit: ReactNode;
}
