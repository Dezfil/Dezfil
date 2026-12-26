import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { PublishedPause } from "@/lib/publish/published-pause";
import { PublishedPauseProvider } from "../../published-pause";
import { HostElement, installDomHost } from "../../testing/dom-host";
import { PublishControl } from "./PublishControl";

/**
 * The builder's Publish button and its panel while published maps are
 * paused: the button and the panel's first line say Paused, the link stays to
 * be copied and offers no way to open it, and the sentence of the pause
 * stands under it. The account and the map's reads are fakes.
 */
vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light" }) }));

const NOTICE: PublishedPause = { sentence: "Visitors see “Map unavailable” until the pause is lifted.",
  link: { label: "How to lift the pause", href: "https://docs.example.test/lift" } };
const AUDIENCE = "Anyone with the link can view";
const FUTURE = "Anyone with the link will be able to view";

const map = (published: boolean, owner: boolean): MapWithLayers =>
  ({ id: "m", name: "Station catchments", layers: [], updatedAt: "2026-10-08T00:00:00Z",
    publishToken: published && owner ? "token-owner" : null, publishedAt: published ? "2026-10-01T00:00:00Z" : null, published }) as unknown as MapWithLayers;

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let container: HostElement;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = String(input);
    if (url === "/api/config") return Response.json({});
    if (url === "/api/account") return Response.json({ account: { id: "a1", isAdmin: false } });
    if (url === "/api/maps/m/published-fields") return Response.json({ layers: [] });
    if (url === "/api/maps/m/publish") {
      return Response.json({ token: "token-owner", publishedAt: "2026-10-01T00:00:00Z", theme: "light",
        viewerControls: { tilt: true, fit: true, theme: true, basemap: true, coords: false } });
    }
    return Response.json({ error: { code: "internal", message: "Unavailable." } }, { status: 500 });
  }));
  host = installDomHost();
  Object.defineProperty(HostElement.prototype, "getBoundingClientRect", { configurable: true, value: () => ({ top: 0 }) });
  Object.assign(host.window, { location: { origin: "https://maps.example.test" } });
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  delete (HostElement.prototype as unknown as Record<string, unknown>).getBoundingClientRect;
  vi.unstubAllGlobals();
});

async function open(pause: PublishedPause | null, published = true, owner = true) {
  await act(async () => root.render(
    <PublishedPauseProvider initial={pause}><PublishControl map={map(published, owner)} onChange={() => {}} /></PublishedPauseProvider>));
  const word = trigger().textContent;
  await act(async () => { trigger().click(); });
  for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  return word;
}
const trigger = () => container.querySelector("button")!;
const text = () => container.textContent;
const links = () => container.querySelectorAll("a").map(a => a.getAttribute("href"));
const copy = () => container.querySelectorAll("button").find(b => b.textContent === "Copy link");

describe("a published map in the builder while published maps are paused", () => {
  it("says Published, offers its link and opens it while there is no pause", async () => {
    expect(await open(null)).toBe("Published");
    expect(trigger().getAttribute("data-paused")).toBeNull();
    expect(text()).toContain(AUDIENCE);
    expect(links()).toEqual(["https://maps.example.test/v/token-owner"]);
    expect(copy()!.getAttribute("data-variant")).toBe("primary");
  });

  it("says Paused to its owner, keeps the link to copy, and leads to the pause and nowhere else", async () => {
    expect(await open(NOTICE)).toBe("Paused");
    expect(trigger().getAttribute("data-paused")).toBe("true");
    expect(text()).toMatch(/Paused · published [^·]+maps\.example\.test\/v\/token-ownerCopy linkNobody can open this link for nowVisitors see/);
    expect(text()).not.toContain(AUDIENCE);
    expect(links()).toEqual([NOTICE.link!.href]);
    expect(copy()!.getAttribute("data-variant")).toBe("secondary");
    expect(container.querySelectorAll("button").map(b => b.textContent)).toContain("Unpublish");
  });

  it("promises no live map with the embed code either", async () => {
    const shown: (string | null)[] = [];
    for (const pause of [null, NOTICE]) {
      await open(pause);
      await act(async () => { container.querySelectorAll("button").find(b => b.textContent === "Embed")!.click(); });
      shown.push(container.querySelector("p")!.textContent.trim());
      await act(async () => root.unmount());
      root = createRoot(container as unknown as Element);
    }
    expect(shown).toEqual(["Paste this into any page. The map stays live at this link.", "Paste this into any page. The map shows there once the pause is lifted."]);
  });

  it("says so to a project member, who is shown neither the link nor a way to the pause", async () => {
    expect(await open({ sentence: "Until it is lifted.", link: null }, true, false)).toBe("Paused");
    expect(text()).toContain("Nobody can open its link for nowUntil it is lifted.");
    expect(links()).toEqual([]);
  });

  it("lets a draft be published, and says when its link will open", async () => {
    expect(await open(NOTICE, false)).toBe("Publish");
    expect(trigger().getAttribute("data-paused")).toBeNull();
    expect(text()).toContain("Publish mapPublished maps are paused. Its link opens once the pause is lifted.");
    expect(text()).not.toContain(FUTURE);
  });
});
