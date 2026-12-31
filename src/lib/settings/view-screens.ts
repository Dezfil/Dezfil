/** The pages that keep an account's Grid or List, and, all but one project's
 * own page, the order of their list. */
export const VIEW_SCREENS = ["maps", "data", "workflows", "projects", "project"] as const;
export type ViewScreen = (typeof VIEW_SCREENS)[number];
export const isSorted = (screen: ViewScreen): screen is Exclude<ViewScreen, "project"> => screen !== "project";
