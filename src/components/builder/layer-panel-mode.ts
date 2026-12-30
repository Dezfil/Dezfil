"use client";

import { rootPick } from "../look/root-pick";

/**
 * How much of a layer's settings the panel shows, as the person picked it on
 * the Appearance page.
 *
 *   full   every type and every section, open
 *   short  the types that fit the layer; the sections rarely changed start
 *          closed and say what is set
 */
export type LayerPanelMode = "full" | "short";

export const useLayerPanelMode: () => LayerPanelMode = rootPick("data-look-layerpanel", "full", "short");
