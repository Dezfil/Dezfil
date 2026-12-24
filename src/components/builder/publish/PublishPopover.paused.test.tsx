import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { cssRules } from "../../testing/css-rules";
import { installDomHost, type HostElement } from "../../testing/dom-host";
import { PublishPopover } from "./PublishPopover";

/**
 * The publish popover of a published map while public access is paused:
 * one sentence about the server's published maps stands where the audience
 * is stated, for the owner, whose link it sits under, and for a project
 * member, who is shown no link. Nothing else of the panel changes. The
 * runtime read, the account and the map's reads are fakes.
 */
vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light" }) }));

const PAUSED = "Published maps on this server are paused. Their links open once the pause is lifted.";
const AUDIENCE = "Anyone with the link can view";
const FUTURE = "Anyone with the link will be able to view";

const map = (published: boolean, owner: boolean): MapWithLayers =>
  ({ id: "m", name: "Station catchments", layers: [], updatedAt: "2026-10-08T00:00:00Z",
    publishToken: published && owner ? "token-owner" : null, publishedAt: published ? "2026-10-01T00:00:00Z" : null, published }) as unknown as MapWithLayers;

let config: Record<string, unknown> | null;
let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let container: HostElement;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = String(input);
    if (url === "/api/config" && config) return Response.json(config);
    if (url === "/api/account") return Response.json({ account: { id: "a1", isAdmin: false } });
    if (url === "/api/maps/m/published-fields") return Response.json({ layers: [] });
    if (url === "/api/maps/m/publish") {
      return Response.json({ token: "token-owner", publishedAt: "2026-10-01T00:00:00Z", theme: "light",
        viewerControls: { tilt: true, fit: true, theme: true, basemap: true, coords: false } });
    }
    return Response.json({ error: { code: "internal", message: "Unavailable." } }, { status: 500 });
  }));
  host = installDomHost();
  Object.assign(host.window, { location: { origin: "https://maps.example.test" } });
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  vi.unstubAllGlobals();
});

async function open(published: boolean, owner: boolean) {
  await act(async () => root.render(<PublishPopover map={map(published, owner)} onChange={() => {}} />));
  for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}
const sentences = () => [PAUSED, AUDIENCE, FUTURE].filter(sentence => container.textContent.includes(sentence));
const buttons = () => container.querySelectorAll("button").map(element => element.textContent);

describe("a published map's panel while public access is paused", () => {
  for (const [who, owner] of [["its owner", true], ["a project member", false]] as const) {
    it(`says so to ${who} in the audience's place, and draws the rest as it does otherwise`, async () => {
      config = { publicAccessPaused: false };
      await open(true, owner);
      expect(sentences()).toEqual([AUDIENCE]);
      const otherwise = { buttons: buttons(), text: container.textContent };
      act(() => root.unmount());
      root = createRoot(container as unknown as Element);
      config = { publicAccessPaused: true };
      await open(true, owner);
      expect(sentences()).toEqual([PAUSED]);
      expect({ buttons: buttons(), text: container.textContent.replace(PAUSED, AUDIENCE) }).toEqual(otherwise);
      expect(container.textContent.includes("/v/token-owner")).toBe(owner);
    });
  }

  it.each([[true, 2], [false, 0]])("divides the sentence from a link, and from nothing where none is shown: owner %j", async (owner, above) => {
    config = { publicAccessPaused: true };
    await open(true, owner);
    const line = container.querySelectorAll("p").find(element => element.textContent === PAUSED)!;
    expect([...line.parentNode!.childNodes].indexOf(line)).toBe(above);
    // The line above it is drawn after something else in the box alone.
    const divided = cssRules("src/components/builder/publish/PublishPopover.module.css")
      .filter(rule => rule.selector.endsWith(".audience") && /border-top:/.test(rule.body)).map(rule => rule.selector);
    expect(divided).toEqual([".hero > * + .audience"]);
  });

  it("keeps the audience of a map not yet published: what publishing it will mean", async () => {
    config = { publicAccessPaused: true };
    await open(false, true);
    expect(sentences()).toEqual([FUTURE]);
  });

  it.each([{}, null])("draws as it always has when the runtime read is %j", async (read) => {
    config = read;
    await open(true, true);
    expect(sentences()).toEqual([AUDIENCE]);
  });
});
