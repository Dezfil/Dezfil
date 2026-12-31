import { useEffect, type ComponentProps } from "react";
import type { MapWidget } from "@/lib/widgets";
import { useWidgetDrafts } from "../builder/widget-editor/use-widget-drafts";
import { WidgetsTab } from "../builder/WidgetsTab";

/** The Widgets tab with what the builder keeps for it, which stays when the
 * tab is not shown. `focus` asks for a widget's editor, as its card's menu on
 * the map does. */
export function WidgetsTabHost({ shown = true, focus = null, onPreview, ...tab }: Omit<ComponentProps<typeof WidgetsTab>, "drafts"> & {
  shown?: boolean;
  focus?: { id: string; nonce: number } | null;
  onPreview?: (widget: MapWidget | null) => void;
}) {
  const drafts = useWidgetDrafts(tab.map);
  const { show, preview } = drafts;
  useEffect(() => { if (focus) show(focus.id); }, [focus?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each request
  useEffect(() => onPreview?.(shown ? preview : null), [onPreview, shown, preview]);
  return shown ? <WidgetsTab {...tab} drafts={drafts} /> : null;
}
