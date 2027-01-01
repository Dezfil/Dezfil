import { useEffect, type ComponentProps } from "react";
import type { MapWidget } from "@/lib/widgets";
import { useWidgetDrafts, type WidgetDrafts } from "../builder/widget-editor/use-widget-drafts";
import { WidgetsTab } from "../builder/WidgetsTab";

/** The Widgets tab with what the builder keeps for it, which stays when the
 * tab is not shown. `focus` asks for a widget's editor, as its card's menu on
 * the map does. Whatever is saved is stored at once. */
export function WidgetsTabHost({ shown = true, focus = null, onPreview, onTyped, onChange, ...tab }: Omit<ComponentProps<typeof WidgetsTab>, "drafts" | "onChange"> & {
  shown?: boolean;
  focus?: { id: string; nonce: number } | null;
  onPreview?: (widget: MapWidget | null) => void;
  onTyped?: (typed: WidgetDrafts["typed"]) => void;
  onChange: (widgets: MapWidget[]) => void;
}) {
  const drafts = useWidgetDrafts(tab.map, { acceptedMap: tab.map, stale: false, kept: null });
  const { show, preview, typed } = drafts;
  useEffect(() => { if (focus) show(focus.id); }, [focus?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each request
  useEffect(() => onPreview?.(shown ? preview : null), [onPreview, shown, preview]);
  useEffect(() => onTyped?.(typed), [onTyped, typed]);
  return shown ? <WidgetsTab {...tab} drafts={drafts} onChange={(widgets, answered) => { onChange(widgets); answered?.({ stored: { ...tab.map, widgets } }); }} /> : null;
}
