import { act, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SaveWatch } from "../../save-again";
import { installDomHost, type HostElement } from "../../testing/dom-host";
import { AddLayerTrigger } from "../add-layer/AddLayerCatalog";
import { RAIL_TABS, type RailTab } from "../builder-shell-state";
import { BuilderStageControls } from "../BuilderStageControls";
import { InspectorCard } from "../InspectorCard";
import { PhoneChrome } from "./PhoneChrome";
import { usePhoneSheet } from "./use-phone-sheet";

/**
 * The builder's parts in a window of a phone's size, mounted for real: the
 * page is marked, the panel is a card its tabs bring up and put away, the
 * header's place is taken by a row and four buttons, and what a phone cannot
 * do is not there, but said.
 */

vi.mock("next/link", () => ({ default: ({ children, ...rest }: { children: ReactNode; href: string }) => <a {...rest}>{children}</a> }));
vi.mock("../publish/PublishControl", () => ({ PublishControl: () => <button>Publish</button> }));

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let page: HostElement;
let mouse = false;
const size = (width: number, height: number) => Object.assign(host.document.documentElement, { clientWidth: width, clientHeight: height });
beforeEach(() => {
  host = installDomHost();
  size(390, 844);
  Object.assign(host.window, { matchMedia: () => ({ matches: mouse }) });
  page = host.document.createElement("div");
  host.document.body.appendChild(page);
  root = createRoot(page as unknown as Element);
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); });
const show = (node: ReactNode) => act(async () => root.render(node));
const named = (name: string) => page.querySelector(`[aria-label="${name}"]`);
const press = (el: HostElement | null) => act(async () => el!.click());

let drawn = 0;
function Panel({ helper = false, trouble = "" }: { helper?: boolean; trouble?: string }) {
  drawn++;
  const [tab, setTab] = useState<RailTab>("layers");
  const sheet = usePhoneSheet({ helper, trouble, overMap: "" });
  return <InspectorCard tabs={RAIL_TABS} tab={tab} onTab={setTab} sheet={sheet}>{`the ${tab}`}</InspectorCard>;
}
const resized = (width: number, height: number) => {
  size(width, height);
  return act(async () => { host.window.dispatchEvent({ type: "resize" } as never); });
};
const stop = () => host.document.body.getAttribute("data-builder-sheet");
const tab = (value: string) => page.querySelector(`[id="builder-tab-${value}"]`);

describe("the panel on a phone", () => {
  it("opens low, comes up for a tab, and is put away by the open one", async () => {
    await show(<Panel />);
    expect(host.document.body.getAttribute("data-builder-phone")).toBe("foot");
    expect([stop(), host.document.body.style["--builder-sheet"]]).toEqual(["0", "69px"]);
    await press(tab("legend"));
    expect([stop(), host.document.body.style["--builder-sheet"]]).toEqual(["1", "388px"]);
    expect(page.textContent).toContain("the legend");
    // Another tab keeps the height; the open one puts the card away.
    await press(tab("basemap"));
    expect(stop()).toBe("1");
    await press(tab("basemap"));
    expect(stop()).toBe("0");
  });

  it("steps up at a tap on its handle, and back down from the top", async () => {
    await show(<Panel />);
    const seen: (string | null)[] = [];
    for (let i = 0; i < 3; i++) { await press(named("Show more") ?? named("Show less")); seen.push(stop()); }
    expect(seen).toEqual(["1", "2", "0"]);
  });

  it("comes up when something went wrong, and with a helper", async () => {
    await show(<Panel trouble="The style was not saved." />);
    expect(stop()).toBe("1");
    // Put away, it comes up again for the next one.
    await press(tab("layers"));
    await show(<Panel trouble={"The style was not saved.\nThe map was not published."} />);
    expect(stop()).toBe("1");
    await show(<Panel />);
    await press(tab("layers"));
    expect(stop()).toBe("0");
    await show(<Panel helper />);
    expect(stop()).toBe("1");
    expect(page.querySelector("[data-builder-pane]")!.hasAttribute("data-helper")).toBe(true);
    await show(<Panel />);
    expect(stop()).toBe("0");
  });

  it("is the panel beside the map in a wide window, and leaves no mark", async () => {
    await show(<Panel />);
    await resized(1280, 800);
    expect(named("Show more")).toBeNull();
    expect(host.document.body.getAttribute("data-builder-phone")).toBeNull();
    expect(host.document.body.style["--builder-sheet"]).toBeUndefined();
    // Nor does it draw again for each step of a wide window's edge.
    drawn = 0;
    for (const width of [1281, 1300, 1400]) await resized(width, 800);
    expect(drawn).toBe(0);
    await resized(700, 800);
    expect(drawn).toBeGreaterThan(0);
  });

  it("stays the panel in a low window with a mouse, and is the card under a finger", async () => {
    let coarse = false;
    Object.assign(host.window, { matchMedia: (query: string) => ({ matches: query === "(pointer: coarse)" && coarse }) });
    await show(<Panel />);
    await resized(844, 390);
    expect(host.document.body.getAttribute("data-builder-phone")).toBeNull();
    coarse = true;
    await resized(844, 391);
    expect(host.document.body.getAttribute("data-builder-phone")).toBe("side");
  });
});

describe("what stands over the map on a phone", () => {
  const history = {
    canUndo: true, canRedo: false,
    undoTarget: { eligible: true, reason: null, steps: [] }, redoTarget: null,
  } as never;

  it("is the way back, the map's name, Publish, the two helpers, Undo and Redo", async () => {
    const pressed: string[] = [];
    const tools = { open: false, analyze: (id: string) => pressed.push(`tools for ${id}`) };
    await show(
      <PhoneChrome
        map={{ name: "Cycling in Vale Novo", layers: [] } as never}
        history={history}
        onUndo={() => pressed.push("undo")}
        onRedo={() => pressed.push("redo")}
        assistant={{ open: false, triggerRef: { current: null }, triggerProps: { "aria-expanded": false, "aria-controls": "builder-assistant" }, onToggle: () => pressed.push("assistant") }}
        tools={{ state: tools as never, selectedLayerId: "layer-1", hidden: false }}
        onPublishChange={() => {}}
      />,
    );
    expect(named("Back to Maps")!.getAttribute("href")).toBe("/maps");
    expect(page.querySelector("h1")!.textContent).toBe("Cycling in Vale Novo");
    expect(page.textContent).toContain("Publish");
    for (const name of ["Open assistant", "Tools", "Undo", "Nothing to redo"]) await press(named(name));
    // Redo has nothing to give back, so its button is off.
    expect(pressed).toEqual(["assistant", "tools for layer-1", "undo"]);
  });

  it("has no drawing and no fullscreen, and says what wants a wider window", async () => {
    const draw = { mode: { open: false, tool: null, selected: null }, session: { session: null, waiting: [] }, selectedRing: null };
    const parts = (
      <>
        <BuilderStageControls cameraRef={{ current: null }} bearing={0} pitch={0} onFitAll={() => {}} mapFull={false}
          onMapFull={() => {}} drawCamera={null} draw={draw as never} saving={false} saves={new SaveWatch()} notice={null} />
        <AddLayerTrigger onOpen={() => {}} />
      </>
    );
    await show(parts);
    expect(named("Fit to data")).not.toBeNull();
    expect([named("Draw"), named("Fullscreen map"), named("Hide tooltips")]).toEqual([null, null, null]);
    const said = "Adding a layer, editing its SQL, drawing, search and export need a wider window.";
    expect(page.textContent).toContain(said);
    await resized(1280, 800);
    expect([named("Draw"), named("Fullscreen map")]).not.toContain(null);
    expect(page.textContent).not.toContain(said);
    expect(page.textContent).toContain("Add layer");
  });

  it.each([true, false])("has the tooltip button for a pointer that can rest on something, however narrow the window (a mouse: %s)", async (there) => {
    mouse = there;
    const draw = { mode: { open: false, tool: null, selected: null }, session: { session: null, waiting: [] }, selectedRing: null };
    await show(<BuilderStageControls cameraRef={{ current: null }} bearing={0} pitch={0} onFitAll={() => {}} mapFull={false}
      onMapFull={() => {}} drawCamera={null} draw={draw as never} saving={false} saves={new SaveWatch()} notice={null} />);
    expect([named("Fit to data") !== null, named("Hide tooltips") !== null]).toEqual([true, there]);
    mouse = false;
  });
});
