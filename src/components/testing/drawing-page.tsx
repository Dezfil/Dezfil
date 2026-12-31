import { act, useEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { createRoot, type Root } from "react-dom/client";
import { vi } from "vitest";
import { dispatchAssistantTestRoute } from "@/lib/assistant/testing/route-dispatch";
import type { Bounds } from "@/lib/geo-bounds";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { testAccountRequest } from "@/lib/test-support/accounts";
import { DrawDock } from "../builder/draw/DrawDock";
import { armDrawTool, drawState, openDraw, resetDraw, type DrawTool } from "../builder/draw/draw-mode";
import { DrawOverlay } from "../builder/draw/DrawOverlay";
import { DrawPill } from "../builder/draw/DrawPill";
import { ShapesNotSaved } from "../builder/draw/ShapesNotSaved";
import { UnsavedShapes, UnsavedShapesContext } from "../builder/draw/unsaved-shapes";
import { useDrawIntegration } from "../builder/draw/use-draw-integration";
import { useDrawing } from "../builder/draw/use-drawing";
import { SharedHistoryControls } from "../builder/SharedHistoryControls";
import { UnsavedMapProvider } from "../builder/unsaved/marks";
import { useMapStates } from "../builder/unsaved/use-map-states";
import { useBuilderMutations, useBuilderReload } from "../builder/use-builder-mutations";
import { useLayerRenders } from "../builder/use-layer-renders";
import { DocumentEditorContext } from "../document-editor-context";
import type { CameraHandle } from "../map/camera-handle";
import { SignedIn } from "../sharing/signed-in";
import { HostElement, HostEvent, installDomHost } from "./dom-host";

/**
 * A builder's page around drawing, as one person has it open: the page's own
 * hooks, its draw surface and its two history buttons, over the shipped
 * routes and the real store. Only the canvas is a stand-in, with a camera
 * that takes a pixel for a degree. A test can hold an answer back, or give
 * one of its own, and so decides what is still on its way, and it can put
 * another part of the builder beside the drawing.
 */

const camera = {
  project: ([x, y]: [number, number]) => ({ x, y }),
  unproject: ({ x, y }: { x: number; y: number }) => [x, y],
  onCameraMove: () => () => {},
} as unknown as CameraHandle;

const cameraRef = { current: null };
const NO_LAYERS: MapWithLayers["layers"] = [];

interface Rule {
  matches: string;
  before?: Promise<void>;
  after?: Promise<void>;
  instead?: () => Response;
  met: () => void;
}

type Mutations = ReturnType<typeof useBuilderMutations>;
/** What a part of the builder beside the drawing is given. */
export interface Beside { map: MapWithLayers; setMap: Dispatch<SetStateAction<MapWithLayers | null>>; mutations: Mutations; draw: ReturnType<typeof useDrawIntegration> }

export async function drawingPage(account: string, mapId: string, Beside?: (page: Beside) => ReactNode, slots: readonly string[] = []) {
  let under = 0;
  const slow = new Map<string, number>();
  const rules: Rule[] = [], sent: string[] = [], said: string[] = [], fits: Bounds[] = [];
  const ask = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const line = `${init?.method ?? "GET"} ${String(input)}`;
    sent.push(line);
    under += 1;
    try {
      for (const [matches, ms] of slow) if (line.startsWith(matches)) await new Promise((go) => setTimeout(go, ms));
      const at = rules.findIndex(({ matches }) => line.startsWith(matches));
      const [rule] = at < 0 ? [] : rules.splice(at, 1);
      if (rule?.before) rule.met();
      await rule?.before;
      if (rule?.instead) return rule.instead();
      const request = new Request(`http://instance.test${String(input)}`, { ...init, signal: null });
      const response = await dispatchAssistantTestRoute(testAccountRequest(request, undefined, account));
      if (rule?.after) rule.met();
      await rule?.after;
      return response;
    } finally { under -= 1; }
  };

  const host = installDomHost();
  Object.assign(host.window, { setTimeout, clearTimeout, setInterval, clearInterval, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    getComputedStyle: () => ({ transform: "", transformOrigin: "" }), Document: class {}, HTMLElement: class {}, SVGElement: class {} });
  host.document.addEventListener("keydown", (e) => { host.window.dispatchEvent(e); });
  // The places in the header that the page fills.
  for (const id of slots) host.document.body.appendChild(host.document.createElement("div")).setAttribute("id", id);
  vi.stubGlobal("fetch", ask);
  vi.stubGlobal("HTMLElement", HostElement);
  for (const field of ["HTMLInputElement", "HTMLTextAreaElement"]) vi.stubGlobal(field, class {});
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  for (const [name, value] of Object.entries({ getBoundingClientRect: () => ({ left: 0, top: 0 }), setPointerCapture() {}, releasePointerCapture() {} }))
    Object.defineProperty(HostElement.prototype, name, { configurable: true, value });

  let shown!: { map: MapWithLayers | null; mutations: Mutations; draw: ReturnType<typeof useDrawIntegration>; unsaved: ReturnType<typeof useMapStates>["unsaved"]; renders: ReturnType<typeof useLayerRenders>["renders"]; selectedId: string | null };
  const setMapProjectId = () => {}, announce = (words: string) => { said.push(words); };
  const setFitBounds: Dispatch<SetStateAction<Bounds | null>> = (next) => { if (next && typeof next !== "function") fits.push(next); };
  function Page() {
    const [map, setMap] = useState<MapWithLayers | null>(null);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const { renders, rendersRef, refreshLayer, rereadRows, replaceRenders, whenPlaced } = useLayerRenders();
    const mutations = useBuilderMutations({ mapId, map, setMap, rendersRef, replaceRenders, setSelectedId, refreshLayer });
    const importFocusRef = useRef({ active: false });
    useBuilderReload({ mapId, mutations, importFocusRef, setMap, setMapProjectId, replaceRenders,
      setFitBounds, whenPlaced, cameraRef });
    const draw = useDrawIntegration({
      mapId,
      turn: mutations.drawTurn, sequence: mutations.sequence, shapes: mutations.shapes, drew: mutations.drew, known: mutations.known,
      reloadKey: mutations.reloadKey, reload: mutations.reload, reloadDrawn: mutations.reloadDrawn, selectLayer: setSelectedId, refreshLayer: rereadRows,
      layers: map?.layers ?? NO_LAYERS, announce, offerPickedLayer: () => false,
    });
    const drawing = useDrawing(mutations.shapes);
    const { unsaved, off } = useMapStates(mapId, mutations, map);
    const erase = (selection: Parameters<typeof draw.session.deleteFeature>[0]) => void draw.session.deleteFeature(selection);
    useEffect(() => { shown = { map, mutations, draw, unsaved, renders, selectedId }; });
    return <DocumentEditorContext.Provider value={mutations}><UnsavedMapProvider value={unsaved}>
      <SharedHistoryControls history={mutations.history} saving={mutations.sequence.editing} drawing={drawing} off={off}
        onUndo={() => void mutations.applyHistory("undo")} onRedo={() => void mutations.applyHistory("redo")} />
      <DrawOverlay camera={camera} commit={draw.session.commit} waiting={draw.session.waiting} selectedGeometry={draw.selectedRing} onMoveVertex={draw.moveVertex} />
      <DrawDock committedCount={draw.session.session?.committed.length ?? 0} layerName={draw.session.session?.layerName ?? null} onDeleteSelected={erase} />
      <DrawPill onDeleteSelected={erase} />
      <ShapesNotSaved session={draw.session} />
      <p data-said="">{mutations.failures.history}</p>
      {Beside && map && <Beside map={map} setMap={setMap} mutations={mutations} draw={draw} />}
    </UnsavedMapProvider></DocumentEditorContext.Provider>;
  }

  let root: Root, page: HostElement, unsaved = new UnsavedShapes();
  /** Everything the page set going has come to rest, but for what is held. */
  const settle = async (held = 0) => {
    for (let still = 0, turns = 0; still < 6; still += 1, turns += 1) {
      if (turns > 3_000) throw new Error(`The page is still asking: ${sent.slice(-3).join(", ")}`);
      await act(async () => {
        await new Promise((go) => setTimeout(go, 1));
        if (under > held) still = -1;
      });
    }
  };
  const open = async (held = 0) => {
    page = host.document.createElement("div");
    host.document.body.appendChild(page);
    root = createRoot(page as unknown as Element);
    await act(async () => root.render(<SignedIn account={{ name: account, sqlName: account, pictureVersion: null } as never}>
      <UnsavedShapesContext.Provider value={unsaved}><Page /></UnsavedShapesContext.Provider>
    </SignedIn>));
    await settle(held);
  };
  const leave = () => act(() => { resetDraw(); root.unmount(); host.document.body.removeChild(page); });
  await open();

  const down = (key: string, more: object = {}) =>
    page.dispatchEvent(Object.assign(new HostEvent("keydown", { bubbles: true, cancelable: true }), { key, ...more }));
  const press = {
    button: (way: "undo" | "redo") => { historyButton(way).click(); },
    key: (way: "undo" | "redo") => { down(way === "undo" ? "z" : "y", { ctrlKey: true }); },
  };
  const overlay = () => page.querySelectorAll("svg").find((svg) => !svg.closest("button"));
  /** The two history buttons are the first of the page. */
  const historyButton = (way: "undo" | "redo") => page.querySelectorAll("button")[way === "undo" ? 0 : 1];
  return {
    get shown() { return shown; },
    sent, said, fits, press, settle, historyButton,
    /** With what the page draws outside of itself. */
    document: host.document,
    /** What the page says of a press that took nothing. */
    warned: () => page.querySelector("[data-said]")!.textContent,
    /** What it says of shapes that the server refused, with its buttons. */
    notSaved: () => page.querySelector("[data-shapes-kept]"),
    words: (way: "undo" | "redo") => historyButton(way).getAttribute("aria-label"),
    all: (selector: string) => page.querySelectorAll(selector),
    /** What is drawn over the map; undefined where nothing is. */
    overlay,
    pointer: (type: string, clientX: number, clientY: number) => {
      overlay()!.dispatchEvent(Object.assign(new HostEvent(type, { bubbles: true, cancelable: true }), { clientX, clientY, button: 0, pointerId: 1 }));
    },
    /** Without waiting for what it sets going. */
    act: (work: () => void) => act(async () => { work(); }),
    async do(work: () => void) { await act(async () => { work(); }); await settle(); },
    key: down,
    /** Opens the bar where it is closed, and takes a tool. */
    tool: (tool: DrawTool) => { openDraw(); if (drawState().tool !== tool) armDrawTool(tool); },
    click: (...at: [number, number][]) => {
      for (const [clientX, clientY] of at)
        page.querySelector("svg[data-armed]")!.dispatchEvent(Object.assign(new HostEvent("click", { bubbles: true }), { clientX, clientY }));
    },
    /** The next request like this is answered only when the test lets it: held
     * back before the server sees it, or once it is done there. `met` is when
     * it got that far. */
    hold(matches: string, when: "before" | "after" = "after") {
      const go = Promise.withResolvers<void>(), met = Promise.withResolvers<void>();
      rules.push({ matches, [when]: go.promise, met: met.resolve });
      return { met: met.promise, go: go.resolve };
    },
    /** The next request like this never reaches the server. */
    answer(matches: string, instead: () => Response, before?: Promise<void>) { rules.push({ matches, instead, before, met: () => {} }); },
    /** The answers that no request has asked for go. */
    forget() { rules.length = 0; },
    /** The connection breaks over the next request like this: on its way there,
     * or on the way back, when the work is done. */
    lose(matches: string, way: "there" | "back" = "there") {
      const cut = Promise.reject(new TypeError("Failed to fetch"));
      cut.catch(() => {});
      rules.push({ matches, [way === "there" ? "before" : "after"]: cut, met: () => {} });
    },
    /** From now on every request like this takes so long. */
    slow(matches: string, ms: number) { slow.set(matches, ms); },
    /** The canvas has drawn the tiles it was given, which only it can tell. */
    drawTiles: () => act(async () => {
      for (const { layerId, tiles, drawings } of Object.values(shown.renders)) if (tiles?.url) shown.mutations.known.drawings.tilesShown(layerId, tiles.url, drawings);
    }),
    /** One of them has failed for good. */
    failTiles: () => act(async () => {
      for (const render of Object.values(shown.renders)) if (render.tiles?.url) shown.mutations.known.drawings.tilesFailed(render);
    }),
    /** The page opened anew, but for `held` answers that the test holds back. */
    async reload(held = 0) { unsaved = new UnsavedShapes(); leave(); await open(held); },
    /** The editor put in place of a halted one, on the same page. */
    async recover() { leave(); await open(); },
    close() {
      leave();
      for (const name of ["getBoundingClientRect", "setPointerCapture", "releasePointerCapture"]) delete (HostElement.prototype as unknown as Record<string, unknown>)[name];
      host.uninstall();
    },
  };
}
export type DrawingPage = Awaited<ReturnType<typeof drawingPage>>;
