import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { cssRules } from "../../testing/css-rules";
import { HostElement, HostEvent, installDomHost } from "../../testing/dom-host";
import { SaveWatch } from "../../save-again";
import { BuilderStageControls } from "../BuilderStageControls";
import { openDraw, resetDraw, useDrawMode } from "./draw-mode";

/**
 * What lies over what while drawing is on, and on a phone, which places its
 * parts itself, where the draw bar stands: what the map says of its saves is
 * under it and not behind it. On a wide screen `stage-room.test.ts` holds its
 * place. And where the focus goes when it leaves.
 */

const BAR = "src/components/builder/draw/draw.module.css", STAGE = "src/components/builder/MapBuilder.module.css";
const value = (file: string, selector: string, name: string) =>
  cssRules(file).filter((rule) => rule.selector === selector)
    .map(({ body }) => new RegExp(`(?:^|;)\\s*${name}:\\s*([^;]+)`).exec(body)?.[1].replace(/\s+/g, " ").trim()).find(Boolean);
const PHONE = ":global(body[data-builder-phone]) ";

it("is as wide as its words ask for, and breaks them where its room is narrower", () => {
  expect([value(BAR, ".dock", "width"), value(BAR, ".dock", "margin-inline")]).toEqual(["fit-content", "auto"]);
  for (const part of [".dockTools", ".dockGroup"]) expect(value(BAR, part, "flex-wrap"), part).toBe("wrap");
});

it("breaks the line about a picked shape too, which ends as round as before while it is one line", () => {
  expect([value(BAR, ".pill", "white-space") ?? "normal", value(BAR, ".pill", "flex-wrap")]).toEqual(["normal", "wrap"]);
  // Its buttons are 22 high, with 8 over and under them.
  expect(value(BAR, ".pill", "border-radius")).toBe("var(--radius-card)");
  expect(Number(/--radius-card:\s*(\d+)px/.exec(readFileSync("src/app/globals.css", "utf8"))![1])).toBeGreaterThanOrEqual((22 + 2 * 8) / 2);
});

it.each([["", "16px"], [PHONE, "68px"]])("has the corner under it, by its own height: %s", (page, top) => {
  expect(value(BAR, `${page}.dock`, "top")).toBe(top);
  expect(value(STAGE, `${page}.statusCorner`, "top")).toBe(`calc(${top} + var(--bar-room, 0px))`);
  expect(value(STAGE, ".statusCorner[data-under-draw-bar]", "--bar-room")).toBe("calc(var(--draw-bar-height, 75px) + 8px)");
});

const at = (file: string, selector: string) => Number(value(file, selector, "z-index"));

it.each([
  [STAGE, ".overlayCorner"], [STAGE, ".mapCredit"], [STAGE, ".previewBadge"], [STAGE, ".timelineDock"], [STAGE, ".stageAnchor"],
  ["src/components/ui/SaveStatusChip.module.css", ".corner"], ["src/components/builder/StatusBar.module.css", ".bar"],
  ...[".rail", ".settleStatus", ".hint"].map((part) => ["src/components/widgets/Widgets.module.css", part]),
])("lays the layer that takes the clicks under all that stands over the map: %s %s", (file, part) => {
  expect(at(file, part)).toBeGreaterThan(at(BAR, ".overlay"));
});

it("leaves the bar over the map's buttons, and a card on a phone too", () => {
  const buttons = at(STAGE, ".stageAnchor");
  // The bar comes later in the page, so as high as the buttons is over them.
  expect(at(BAR, ".dock")).toBeGreaterThanOrEqual(buttons);
  expect(at(STAGE, `${PHONE}.statusCorner:has([data-state-card])`)).toBeGreaterThanOrEqual(buttons);
});

let leave = () => {};
afterEach(() => { leave(); vi.unstubAllGlobals(); });

// The map's own overlay is not under test.
vi.mock("./DrawOverlay", () => ({ DrawOverlay: () => null }));

it("hands the bar's height to the corner, only while the bar is there", async () => {
  const host = installDomHost();
  Object.assign(host.window, { matchMedia: () => ({ matches: true }) });
  const tell: (() => void)[] = [];
  vi.stubGlobal("ResizeObserver", class {
    constructor(private readonly fn: () => void) {}
    observe(el: HostElement) { if (el.hasAttribute("data-draw-bar")) { Object.assign(el, { offsetHeight: 93 }); tell.push(this.fn); } }
    disconnect() {}
  });
  Object.assign(host.document.documentElement, { clientWidth: 1280, clientHeight: 800 });
  const page = host.document.createElement("div");
  host.document.body.appendChild(page);
  const root = createRoot(page as unknown as Element);
  leave = () => { act(() => { resetDraw(); root.unmount(); }); host.uninstall(); };
  const show = (open: boolean) => act(async () => {
    if (open) openDraw(); else resetDraw();
    const draw = { mode: { open, tool: null, selected: null }, session: { session: null, waiting: [] }, selectedRing: null };
    root.render(
      <BuilderStageControls cameraRef={{ current: null }} bearing={0} pitch={0} onFitAll={() => {}} mapFull={false} onMapFull={() => {}}
        drawCamera={null} draw={draw as never} saving={false} saves={new SaveWatch()} notice={null} />,
    );
  });
  const corner = () => page.querySelector("[data-save-status-corner]")!;
  await show(false);
  expect(corner().hasAttribute("data-under-draw-bar")).toBe(false);
  await show(true);
  await act(async () => tell.forEach((fn) => fn()));
  expect(corner().hasAttribute("data-under-draw-bar")).toBe(true);
  expect(corner().style["--draw-bar-height"]).toBe("93px");
  await show(false);
  expect(corner().hasAttribute("data-under-draw-bar")).toBe(false);
});

function Page() {
  const draw = { mode: useDrawMode(), session: { session: null, waiting: [] }, selectedRing: null };
  return (
    <main>
      <h1>Harbours</h1>
      <BuilderStageControls cameraRef={{ current: null }} bearing={0} pitch={0} onFitAll={() => {}} mapFull={false} onMapFull={() => {}}
        drawCamera={{} as never} draw={draw as never} saving={false} saves={new SaveWatch()} notice={null} />
    </main>
  );
}

it.each([
  ["the pencil", 1280, "Draw", 0],
  ["the map's name, where the pencil left with the bar", 700, null, 0],
  ["nothing, when Done is clicked", 1280, null, 1],
])("hands the focus from Done to %s", async (_where, width, pencil, detail) => {
  const host = installDomHost();
  Object.assign(host.window, { matchMedia: () => ({ matches: true }) });
  const frame = Object.assign(host.document.documentElement, { clientWidth: 1280, clientHeight: 800 });
  const root = createRoot(host.document.body.appendChild(host.document.createElement("div")) as unknown as Element);
  leave = () => { act(() => { resetDraw(); root.unmount(); }); host.uninstall(); };
  const named = (name: string) =>
    host.document.querySelectorAll("button").find((b) => b.getAttribute("aria-label") === name || b.textContent === name) ?? null;
  await act(async () => root.render(<Page />));
  await act(async () => openDraw());
  // The window gets narrow while drawing is on.
  await act(async () => { frame.clientWidth = width; host.window.dispatchEvent({ type: "resize" }); });
  expect(named("Finish drawing")).not.toBeNull();
  await act(async () => {
    named("Done")!.dispatchEvent(Object.assign(new HostEvent("click", { bubbles: true, cancelable: true }), { detail }));
  });
  expect(named("Done")).toBeNull();
  expect(named("Draw") === null).toBe(width < 760);
  const holds = host.document.activeElement;
  if (detail > 0) expect(holds).toBeNull();
  else expect(holds).toBe(pencil ? named(pencil) : host.document.querySelector("h1"));
  if (holds) expect(holds.isConnected).toBe(true);
});
