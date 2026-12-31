import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("react", async (original) => ({
  ...await original<object>(),
  ...(await import("../workflow-canvas/hook-harness")).hookReact,
}));
vi.mock("./idle-stamp", () => ({ attachIdleStamp: () => {} }));
const imagery = vi.hoisted(() => ({ tell: (() => {}) as (missing: "some" | "all" | null) => void }));
vi.mock("./missing-imagery", () => ({ attachMissingImagery: (_map: unknown, tell: typeof imagery.tell) => { imagery.tell = tell; } }));
vi.mock("./patient-imagery", () => ({ attachPatientImagery: () => {}, styleComesBack: async () => false }));
import { HookHarness } from "../workflow-canvas/hook-harness";
import { emptyStyle, startingStyle, useBasemapStyle } from "./use-basemap-style";

/**
 * A canvas's basemap, by what it is handed: an address it loads, or none for
 * a built-in style this instance has no address for. With none it asks no
 * host for anything and stands on the plain background from the start, as a
 * failed style leaves it.
 */
const A = "https://maps.example/styles/dark", B = "https://maps.example/styles/positron";
const DARK = "#0b0e14", LIGHT = "#e9ecef";

type Handler = (event: unknown) => void;
/** The map as the lifecycle asks it: the styles it is given, its events. */
function fakeMap(first: unknown) {
  const handlers = new Map<string, Handler[]>();
  const host = { dataset: {} as Record<string, string> };
  const map = {
    style: {}, styles: [first],
    setStyle(style: unknown) { map.styles.push(style); map.style = {}; },
    getStyle: () => { const now = map.styles.at(-1); return typeof now === "string" ? { metadata: undefined } : now; },
    getContainer: () => host,
    on(name: string, handler: Handler) { handlers.set(name, [...handlers.get(name) ?? [], handler]); },
    fire(name: string, event: unknown = {}) { handlers.get(name)?.forEach((handler) => handler(event)); },
    painted: () => host.dataset.paintedBasemap,
  };
  return map;
}

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

function mount(url: string | null, color = DARK) {
  const props = { url, color };
  const map = fakeMap(startingStyle(url, color));
  const ref = { current: null as unknown };
  const harness = new HookHarness(() => useBasemapStyle(ref as never, props.url, props.color));
  cleanups.push(() => harness.unmount());
  ref.current = map;
  harness.value.attach(map as never);
  map.fire("style.load");
  return {
    map, failed: () => harness.value.basemapFailed, missing: () => harness.value.missingImagery,
    hand: (next: Partial<typeof props>) => { Object.assign(props, next); harness.render(); map.fire("style.load"); },
  };
}

describe("a canvas's basemap", () => {
  it("starts on the address it is handed, and says which style is painted", () => {
    const canvas = mount(A);
    expect(canvas.map.styles).toEqual([A]);
    expect([canvas.failed(), canvas.map.painted()]).toEqual([false, A]);
  });

  it("tells of satellite images that are missing under a style that did load", () => {
    const canvas = mount(A);
    expect(canvas.missing()).toBeNull();
    imagery.tell("some"); canvas.hand({});
    expect([canvas.missing(), canvas.failed()]).toEqual(["some", false]);
  });

  it("starts on the plain background with no address, and counts as a basemap that failed", () => {
    const canvas = mount(null);
    expect(canvas.map.styles).toEqual([emptyStyle(DARK)]);
    expect([canvas.failed(), canvas.map.painted()]).toEqual([true, undefined]);
  });

  it("recolors the plain background with the theme, still with no address", () => {
    const canvas = mount(null);
    canvas.hand({ color: LIGHT });
    expect(canvas.map.styles).toEqual([emptyStyle(DARK), emptyStyle(LIGHT)]);
    expect(canvas.failed()).toBe(true);
  });

  it("moves between a style with an address and one with none", () => {
    const canvas = mount(A);
    canvas.hand({ url: null });
    expect(canvas.map.styles).toEqual([A, emptyStyle(DARK)]);
    expect([canvas.failed(), canvas.map.painted()]).toEqual([true, undefined]);
    canvas.hand({ url: B });
    expect(canvas.map.styles).toEqual([A, emptyStyle(DARK), B]);
    expect([canvas.failed(), canvas.map.painted()]).toEqual([false, B]);
  });

  it("asks again for the style it left, after one with no address", () => {
    const canvas = mount(A);
    canvas.map.fire("error", { error: { message: "Failed to fetch", url: A } });
    expect(canvas.map.styles.at(-1)).toEqual(emptyStyle(DARK));
    canvas.hand({ url: null });
    canvas.hand({ url: A });
    expect(canvas.map.styles.at(-1)).toBe(A);
    expect(canvas.failed()).toBe(false);
  });

  it("takes no error as its style's own while it has no address", () => {
    const canvas = mount(null);
    // A data layer's trouble, which with a style pending would read as the style's.
    canvas.map.fire("error", { error: { message: "Something else went wrong" } });
    expect(canvas.map.styles).toEqual([emptyStyle(DARK)]);
    expect(canvas.failed()).toBe(true);
  });
});
