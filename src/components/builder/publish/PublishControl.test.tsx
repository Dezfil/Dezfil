import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { SignedIn } from "../../sharing/signed-in";
import { PublishControl } from "./PublishControl";
import { PublishPopover } from "./PublishPopover";

/**
 * The word on the builder's publish button: what one can do with a map of
 * one's own, and how it stands on somebody else's, whose publication is
 * theirs alone. The owner's panel has the link.
 */
vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light" }) }));

const LENA = { name: "Lena Vogel", sqlName: "lena_vogel" };
const JONAS = { name: "Jonas Weber", sqlName: "jonas_weber" };
const map = (over: Partial<MapWithLayers>): MapWithLayers =>
  ({ id: "m", name: "Station catchments", layers: [], updatedAt: "2026-09-02T00:00:00Z", owner: LENA,
    publishToken: null, publishedAt: "2026-09-01T00:00:00Z", published: true, ...over }) as unknown as MapWithLayers;
const button = (me: typeof LENA | null, shown: MapWithLayers) =>
  renderToStaticMarkup(<SignedIn account={me}><PublishControl map={shown} onChange={() => {}} /></SignedIn>);

describe("the publish button", () => {
  it("says Published to the owner and to everyone else who edits the map", () => {
    for (const html of [button(LENA, map({ publishToken: "token-owner" })), button(JONAS, map({}))]) {
      expect(html).toContain('data-published="true"');
      expect(html).toContain(">Published<");
    }
  });

  it("offers Publish on one's own draft alone, and calls somebody else's a draft", () => {
    const draft = map({ published: false, publishedAt: null });
    expect(button(LENA, draft)).toContain(">Publish<");
    expect(button(JONAS, draft)).toContain(">Draft<");
    // Before anyone is known the button is as it is on one's own map.
    expect(button(null, draft)).toContain(">Publish<");
  });

  it("has the link in the owner's panel", () => {
    const owner = renderToStaticMarkup(<PublishPopover map={map({ publishToken: "token-owner" })} onChange={() => {}} />);
    expect(owner).toContain("Copy link");
    expect(owner).toContain("/v/token-owner");
  });
});
