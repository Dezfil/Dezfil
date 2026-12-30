import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import PublishedPageNotFound from "./not-found";
import PublishedPausedPage from "./paused/page";
import RenderNotFound from "../render/not-found";

/**
 * Each document root owns its not-found page. A published address that
 * resolves to nothing (a link taken down, or one never issued) answers with
 * the published view's documented presentation in the published chrome,
 * never the framework's bare page; the render route's is plain.
 */
describe("the published root's not-found page", () => {
  it("says the map is not found and whom to ask for a new link, in the published chrome", () => {
    const markup = renderToStaticMarkup(<PublishedPageNotFound />);
    expect(markup).toMatch(/<h1[^>]*>Map not found<\/h1>/);
    expect(markup).toMatch(/<p[^>]*>The link may be old, or the map is no longer shared\. Ask whoever sent it to you for a new link\.<\/p>/);
    // The published page's own wrapper, at its default theme.
    expect(markup).toMatch(/^<div data-published-view="true" data-view-theme="dark">/);
  });

  it("leaves the render route a plain page with no published chrome", () => {
    const markup = renderToStaticMarkup(<RenderNotFound />);
    expect(markup).toContain("Page not found");
    expect(markup).not.toContain("data-published-view");
    expect(markup).not.toContain("Map not found");
  });
});

/**
 * While public access is paused the front check serves one page at every
 * address under the published root. Outside a pause that page's own address
 * is one more that resolves to nothing.
 */
describe("the published root's paused page", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("says the map is unavailable and to try later, in the published chrome at its default theme", () => {
    vi.stubEnv("DEZFIL_PAUSE_PUBLIC_ACCESS", "1");
    const markup = renderToStaticMarkup(<PublishedPausedPage />);
    expect(markup).toMatch(/<h1[^>]*>Map unavailable<\/h1>/);
    expect(markup).toMatch(/<p[^>]*>Try again later\.<\/p>/);
    expect(markup).toMatch(/^<div data-published-view="true" data-view-theme="dark">/);
    // The not-found page's own layout, with other words.
    const words = (html: string) => html.replace(/>[^<]+</g, "><");
    expect(words(markup)).toBe(words(renderToStaticMarkup(<PublishedPageNotFound />)));
  });

  it.each([undefined, "off"])("is the not-found page while nothing is paused (%s)", (raw) => {
    vi.stubEnv("DEZFIL_PAUSE_PUBLIC_ACCESS", raw);
    expect(() => renderToStaticMarkup(<PublishedPausedPage />)).toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
  });
});
