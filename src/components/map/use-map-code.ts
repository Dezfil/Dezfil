"use client";

import { useEffect } from "react";
import { savesData, whenIdle } from "../at-rest";
import { loadMapCode } from "./map-code";

/** On a page maps are opened from: their code is there before the press. Once
 * what the page itself shows has come and it is idle, and not where the person
 * saves data. `more` is what the page's own maps open in besides. */
export function useMapCodeAtRest(hasCome: boolean, more?: () => Promise<void>): void {
  useEffect(() => (hasCome && !savesData() ? whenIdle(() => {
    void loadMapCode();
    void more?.();
  }) : undefined), [hasCome, more]);
}
