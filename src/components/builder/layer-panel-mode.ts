"use client";

import { useSyncExternalStore } from "react";

/**
 * How much of a layer's settings the panel shows, as the person picked it on
 * the Appearance page.
 *
 *   full   every type and every section, open
 *   short  the types that fit the layer; the sections rarely changed start
 *          closed and say what is set
 *
 * The attribute on the document's root is the store, as it is for the side
 * menu's pick: the workspace is served with it, Appearance restamps it, and the
 * workspace's shell puts another tab's pick there as soon as it is kept.
 */
export type LayerPanelMode = "full" | "short";

const ATTRIBUTE = "data-look-layerpanel";

const read = (): LayerPanelMode => (document.documentElement.getAttribute(ATTRIBUTE) === "short" ? "short" : "full");

function subscribe(onChange: () => void): () => void {
  if (typeof MutationObserver === "undefined") return () => {};
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: [ATTRIBUTE] });
  return () => observer.disconnect();
}

export function useLayerPanelMode(): LayerPanelMode {
  return useSyncExternalStore(subscribe, read, () => "full" as LayerPanelMode);
}
