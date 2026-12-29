import type { Locator, Route } from "@playwright/test";

/**
 * A save the server fails outright: the page keeps the edit and says that it
 * is not saved, and why. A busy, starting or missing server is another matter, whose
 * saves wait and go out again; busy-answers.spec.ts holds that.
 */
export const SAVE_FAILED = "The server could not store this change.";
export const failSave = (route: Route) =>
  route.fulfill({ status: 500, json: { error: { code: "internal", message: SAVE_FAILED } } });
/** What the map says of it, on a card over itself: it has asked the server
 * again by then, and the change was not there. */
export const MAP_SAVE_FAILED = "The server had a problem. ";
/** The end of that card's sentence, after what it was. */
export const STILL_HERE = "still here, but only on this page.";
/** The card's two ways on. */
export const sendAgain = (card: Locator) => card.getByRole("button", { name: "Try again" }).click();
export const takeBack = (card: Locator) => card.getByRole("button", { name: "Dismiss" }).click();
