"use client";

import { useViewPrefs } from "../use-view-prefs";
import type { HomeView } from "./HomeSections";

const NO_SORTS: readonly string[] = [];

/** Grid or List on a project's page, kept with the account like the views of
 * the list pages: the same for every project. `settled` as there: before it
 * neither is drawn. */
export function useHomeView(): { view: HomeView; settled: boolean; setView: (view: HomeView) => void } {
  const { view, settled, setView } = useViewPrefs("project", "", NO_SORTS);
  return { view: view === "list" ? "list" : "cards", settled, setView: (next) => setView(next === "list" ? "list" : "grid") };
}
