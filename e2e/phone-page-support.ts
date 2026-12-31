// What the pages with a form of their own on a phone are measured by: the two
// widths phones have, a signed-in page at one of them, and what a finger
// would miss on it.
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { phone, type Frame } from "./small-screen-support";

export const FRAMES: Frame[] = [{ width: 390, height: 844 }, { width: 360, height: 640 }];
export const WIDE: Frame = { width: 1280, height: 720 };
export const DESK = { isMobile: false, hasTouch: false };

const open: BrowserContext[] = [];
/** A page of the fixture's admin, or of whoever's `storageState` is given. */
export async function person(browser: Browser, baseURL: string, frame: Frame, extra = {}): Promise<Page> {
  const { context, page } = await phone(browser, baseURL, frame, {
    storageState: ".claude/browser-auth.json", extraHTTPHeaders: { origin: new URL(baseURL).origin }, ...extra,
  });
  open.push(context);
  return page;
}
export async function closePages(): Promise<void> {
  for (const context of open.splice(0)) await context.close();
}

/** Whatever of this part a finger would meet anywhere on the screen, asked at
 * a point every few pixels. */
export async function underFinger(page: Page, part: string): Promise<string[]> {
  return page.evaluate((part) => {
    const met = new Set<string>();
    for (let y = 2; y < innerHeight; y += 6) for (let x = 2; x < innerWidth; x += 6)
      for (const el of document.elementsFromPoint(x, y)) if (el.closest(part)) met.add(`${el.tagName.toLowerCase()} "${(el.textContent ?? "").trim().slice(0, 40)}" at ${x}, ${y}`);
    return [...met].slice(0, 5);
  }, part);
}

/** What a finger misses, and what stands over the page's sides. A link in a
 * sentence is as high as the sentence, and so is a map's credit; the bar and
 * the side menu of the workspace are the same on every page. */
export async function faults(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const wide = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > wide) out.push(`the page scrolls sideways to ${document.documentElement.scrollWidth}`);
    const name = (el: Element) => `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40)}"`;
    for (const el of document.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, summary, [role=button], [role=tab], [role=menuitem]")) {
      const { visibility, opacity, display } = getComputedStyle(el);
      const box = (el.closest("label") ?? el).getBoundingClientRect();
      if (visibility === "hidden" || opacity === "0" || box.width < 1 || el.closest(".maplibregl-ctrl-attrib, nextjs-portal, [inert], header, nav[aria-label='Product navigation']") || (el.matches("a") && (display === "inline" || el.closest("p")))) continue;
      if (box.height < 43.5) out.push(`${name(el)} is ${Math.round(box.height)} high`);
      const cut = (up: Element | null): boolean => !!up && (getComputedStyle(up).overflowX !== "visible" || cut(up.parentElement));
      if ((box.left < -0.5 || box.right > wide + 0.5) && !cut(el.parentElement)) out.push(`${name(el)} ends at ${Math.round(box.right)}`);
    }
    return out;
  });
}
