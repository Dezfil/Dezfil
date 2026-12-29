"use client";

import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import type { MapWidget } from "@/lib/widgets";
import { focusForNow } from "../../ui/focus-for-now";

/** Where the focus goes when a row is deleted with the menu that did it: to
 * the row that took its place, or to Add widget where the last one went, or
 * to the tab's heading while a new widget is being written there. */
export function useFocusAfterDelete(pane: RefObject<HTMLElement | null>, widgets: readonly MapWidget[]): (id: string) => void {
  const going = useRef<{ id: string; next: string | undefined } | null>(null);
  useLayoutEffect(() => {
    const was = going.current;
    if (!was || widgets.some((widget) => widget.id === was.id)) return;
    going.current = null;
    const heads = [...(pane.current?.querySelectorAll<HTMLElement>("[data-widget-head]") ?? [])];
    const to = heads.find((head) => head.dataset.widgetHead === was.next)
      ?? pane.current?.querySelector<HTMLElement>("[data-add-widget-row]");
    if (to) return to.focus();
    const heading = pane.current?.querySelector<HTMLElement>("h4");
    if (heading) focusForNow(heading);
  }, [pane, widgets]);
  return useCallback((id) => {
    going.current = { id, next: widgets[widgets.findIndex((widget) => widget.id === id) + 1]?.id };
  }, [widgets]);
}
