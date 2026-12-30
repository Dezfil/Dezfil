"use client";

import { rootPick } from "./look/root-pick";

/**
 * What a table's card on the Data page has on top, as the person picked it on
 * the Appearance page.
 *
 *   drawing  a drawing of its kind of shapes, its number of rows over it
 *   map      a small map of where its data lies, its number of rows in small
 *            under the name
 */
export type DataCardMode = "drawing" | "map";

export const useDataCardMode: () => DataCardMode = rootPick("data-look-datacards", "drawing", "map");
