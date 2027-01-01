import { useEffect, type ComponentProps } from "react";
import type { MapWidget } from "@/lib/widgets";
import { useWidgetDrafts, type WidgetDrafts } from "../builder/widget-editor/use-widget-drafts";
import { WidgetsTab } from "../builder/WidgetsTab";

/** The Widgets tab with what the builder keeps for it, which stays when the
 * tab is not shown. `focus` asks for a widget's editor, as its card's menu on
 * the map does. Without `saves` whatever is saved is stored at once. */
export function WidgetsTabHost({ shown = true, focus = null, saves, onPreview, onTyped, ...tab }: Omit<ComponentProps<typeof WidgetsTab>, "drafts"> & {
  shown?: boolean;
  saves?: Parameters<typeof useWidgetDrafts>[1];
  focus?: { id: string; nonce: number } | null;
  onPreview?: (widget: MapWidget | null) => void;
  onTyped?: (typed: WidgetDrafts["typed"]) => void;
}) {
  const drafts = useWidgetDrafts(tab.map, saves ?? { acceptedMap: tab.map, stale: false, kept: null });
  const { show, preview, typed } = drafts;
  useEffect(() => { if (focus) show(focus.id); }, [focus?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each request
  useEffect(() => onPreview?.(shown ? preview : null), [onPreview, shown, preview]);
  useEffect(() => onTyped?.(typed), [onTyped, typed]);
  return shown ? <WidgetsTab {...tab} drafts={drafts} /> : null;
}
