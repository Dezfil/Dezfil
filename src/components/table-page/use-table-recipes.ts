"use client";

import { useEffect } from "react";
import type { RecipeSummary } from "../builder/drawer/recipe-model";
import { useRecipes } from "../builder/drawer/use-recipes";
import { pause, waitAfter, whenShown } from "../server-wait";

/** The workflows behind a table's page; null while they are not known. A page
 * that waits for a run would wait for good after one lost answer, so they are
 * asked for again, less and less often, while somebody looks. */
export function useTableRecipes(): { recipes: RecipeSummary[] | null; reload: () => void } {
  const { recipes, error, reload } = useRecipes();
  const failed = error !== null;
  useEffect(() => {
    if (!failed) return;
    const left = new AbortController();
    void (async () => {
      for (let tries = 1; !left.signal.aborted; tries += 1) {
        await pause(waitAfter(tries), left.signal);
        await whenShown(left.signal);
        if (!left.signal.aborted) reload();
      }
    })();
    return () => left.abort();
  }, [failed, reload]);
  return { recipes: failed ? null : recipes, reload };
}
