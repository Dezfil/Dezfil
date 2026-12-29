"use client";

import { useEffect, useSyncExternalStore } from "react";
import { lookAttributes, type Look } from "@/lib/look";
import { hearOtherTabs } from "../look/other-tabs";
import { useSignedInSqlName } from "../sharing/signed-in";

/**
 * How much of a layer's settings the panel shows, as the person picked it on
 * the Appearance page.
 *
 *   full   every type and every section, open
 *   short  the types that fit the layer; the sections rarely changed start
 *          closed and say what is set
 *
 * The attribute on the document's root is the store, as it is for the side
 * menu's pick: the workspace is served with it and Appearance restamps it. A
 * map open in another tab takes the pick as soon as it is kept.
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

/** Put another tab's pick on this document's root. */
export function takeLayerPanel(root: Element, look: Look): void {
  const value = lookAttributes(look)[ATTRIBUTE];
  if (value === undefined) root.removeAttribute(ATTRIBUTE);
  else root.setAttribute(ATTRIBUTE, value);
}

export function useLayerPanelMode(): LayerPanelMode {
  const account = useSignedInSqlName();
  useEffect(() => hearOtherTabs(account, (look) => takeLayerPanel(document.documentElement, look)), [account]);
  return useSyncExternalStore(subscribe, read, () => "full" as LayerPanelMode);
}
