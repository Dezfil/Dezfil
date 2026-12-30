import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { PublishedPause } from "@/lib/publish/published-pause";
import { PublishedPauseProvider } from "../../published-pause";
import { SignedIn } from "../../sharing/signed-in";
import { HostElement, installDomHost } from "../../testing/dom-host";
import { PublishControl } from "./PublishControl";

/**
 * The builder's publish button and panel for the two people who edit a map
 * they do not own: an Editor, and the owner of the project it is filed in.
 * Publishing is the map owner's alone, so nothing here may send a write or
 * look as if it could, while what the map shares can still be read. The
 * owner's own panel stands beside it as the counterpart. The map is what the
 * server answers each of them: its link is told to its owner only.
 */
vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light" }) }));

const LENA = { name: "Lena Vogel", sqlName: "lena_vogel" };
const OTHERS = [
  ["an Editor", { name: "Jonas Weber", sqlName: "jonas_weber" }],
  ["the project's owner", { name: "Pat Holm", sqlName: "pat_holm" }],
] as const;
const PAUSE: PublishedPause = { sentence: "Visitors see “Map unavailable” until the pause is lifted.", link: null };

const map = (published: boolean, me: { sqlName: string }, name = "Collisions"): MapWithLayers =>
  ({ id: "m", name, layers: [], updatedAt: "2026-10-08T00:00:00Z", owner: LENA, home: "lena_vogel",
    publishToken: published && me.sqlName === LENA.sqlName ? "token-owner" : null,
    publishedAt: published ? "2026-10-01T00:00:00Z" : null, published }) as unknown as MapWithLayers;

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let container: HostElement;
let sent: [string, string][];

beforeEach(() => {
  sent = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    sent.push([init?.method ?? "GET", url]);
    if (url === "/api/config") return Response.json({ rules: { "publishing.publish": "none" } });
    if (url === "/api/account") return Response.json({ account: { id: "a1", isAdmin: false } });
    if (url === "/api/maps/m/dependencies") return Response.json({ datasets: [{ qualifiedName: "lena_vogel.districts" }] });
    if (url === "/api/maps/m/published-fields") {
      return Response.json({ layers: [{ layerId: "l1", name: "Districts", mode: "list", list: ["rate"],
        fields: [{ name: "rate", required: false }], available: ["rate", "residents"] }] });
    }
    if (url === "/api/maps/m/publish") {
      return Response.json({ publishedAt: "2026-10-01T00:00:00Z", theme: "light",
        viewerControls: { tilt: true, fit: true, tooltips: true, tooltipButton: true, basemap: true, coords: false } });
    }
    return Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });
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

async function settle() {
  for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}
async function open(published: boolean, me: { name: string; sqlName: string }, { pause = null as PublishedPause | null, name = "Collisions" } = {}) {
  await act(async () => root.render(
    <SignedIn account={me}>
      <PublishedPauseProvider initial={pause}><PublishControl map={map(published, me, name)} onChange={() => {}} /></PublishedPauseProvider>
    </SignedIn>));
  const trigger = container.querySelector("button")!;
  const word = trigger.textContent;
  await act(async () => { trigger.click(); });
  await settle();
  return { word, trigger };
}
const buttons = () => container.querySelectorAll("button").map(b => b.textContent);
const button = (text: string) => container.querySelectorAll("button").find(b => b.textContent === text)!;
const checkbox = (text: string) => container.querySelectorAll("label").find(l => l.textContent === text)?.querySelector("input");
const text = () => container.textContent;
/** Opens the row of shared fields and its one layer's list. */
async function showFields(heading: string) {
  await act(async () => container.querySelectorAll("button").find(b => b.textContent.startsWith(heading))!.click());
  await act(async () => button("Show").click());
}
const writes = () => sent.filter(([method]) => method !== "GET");

for (const [who, me] of OTHERS) {
  describe(`the publish panel for ${who}`, () => {
    it("calls a map that is not published a draft and says who can publish it", async () => {
      const { word, trigger } = await open(false, me);
      expect(word).toBe("Draft");
      expect(trigger.getAttribute("data-draft")).toBe("true");
      expect(text()).toContain("Only Lena can publish this mapAsk Lena when it is ready.");
      expect(text()).toContain("This map reads the dataset lena_vogel.districts.");
      expect(buttons()).not.toContain("Publish map");
      // The instance's rule on who may publish is about one's own maps.
      expect(text()).not.toContain("on this instance");
      expect(text()).not.toContain("Anyone with the link");
    });

    it("asks for no name of an unnamed map", async () => {
      await open(false, me, { name: "Untitled map" });
      expect(container.querySelectorAll("input")).toHaveLength(0);
    });

    it("says of a published map since when, that anyone with the link can view it, and who can change that", async () => {
      const { word, trigger } = await open(true, me);
      expect(word).toBe("Published");
      expect(trigger.getAttribute("data-draft")).toBeNull();
      expect(text()).toMatch(/Published · .+Anyone with the link can view/);
      expect(text()).toContain("Only Lena can change thisThe settings below and unpublishing are up to Lena. Ask Lena for the link.");
      for (const gone of ["Unpublish", "Embed", "Copy link", "Publish map"]) expect(buttons(), gone).not.toContain(gone);
      expect(container.querySelectorAll("a")).toHaveLength(0);
      for (const start of ["Light", "Dark", "On", "Off"]) expect(button(start).disabled, start).toBe(true);
      expect(button("Light").getAttribute("aria-pressed")).toBe("true");
      for (const control of ["Zoom", "North", "3D tilt", "Fit to data", "Tooltip button", "Basemap picker", "Cursor coordinates"]) {
        expect(checkbox(control)!.disabled, control).toBe(true);
      }
    });

    for (const [published, heading] of [[false, "Fields readers will see"], [true, "Fields readers can see"]] as const) {
      it(`shows the fields under “${heading}” and offers to edit none`, async () => {
        await open(published, me);
        await showFields(heading);
        for (const field of ["rate", "residents"]) expect(checkbox(field)!.disabled, field).toBe(true);
        expect(checkbox("rate")!.checked).toBe(true);
        for (const gone of ["Edit", "Done", "Reset to automatic"]) expect(buttons(), gone).not.toContain(gone);
        await act(async () => button("Hide").click());
        expect(checkbox("rate")).toBeUndefined();
        expect(writes()).toEqual([]);
      });
    }

    it("says so while published maps are paused, before and after publishing", async () => {
      expect((await open(true, me, { pause: PAUSE })).word).toBe("Paused");
      expect(text()).toContain(`Nobody can open its link for now${PAUSE.sentence}`);
      expect(text()).toContain("Only Lena can change this");
      act(() => root.unmount());
      root = createRoot(container as unknown as Element);
      expect((await open(false, me, { pause: PAUSE })).word).toBe("Draft");
      expect(text()).toContain("Published maps are paused. Its link opens once the pause is lifted.");
    });
  });
}

describe("the publish panel for the map's owner", () => {
  it("offers to publish a draft, held only by the instance's rule", async () => {
    const { word, trigger } = await open(false, LENA);
    expect([word, trigger.getAttribute("data-draft")]).toEqual(["Publish", null]);
    expect(button("Publish map").disabled).toBe(true);
    expect(text()).toContain("No one can publish maps on this instance.");
    expect(text()).not.toContain("Only Lena");
  });

  it("keeps the link, the embed and Unpublish of a published one", async () => {
    await open(true, LENA);
    for (const kept of ["Copy link", "Embed", "Unpublish"]) expect(buttons(), kept).toContain(kept);
    expect(text()).not.toContain("Only Lena");
  });
});
