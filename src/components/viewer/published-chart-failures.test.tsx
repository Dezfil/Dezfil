import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BUILT_IN_ATTRIBUTION } from "@/lib/basemap";
import { defaultStyle } from "@/lib/style/defaults";
import { BASEMAPS } from "@/lib/test-support/basemaps";
import { HostElement, installDomHost } from "../testing/dom-host";
import { wire, type WireCall } from "../workflow-canvas/fetch-wire";
import { PublishedView, type ViewData } from "./PublishedView";
import { linkAddresses } from "./view-addresses";

/**
 * What a published page says in place of a chart's content, and beside a
 * layer that stays drawn without the reader's selection: the same sentences
 * as for a layer that is missing, with another try only where one can help.
 */

vi.mock("next/dynamic", () => ({ default: () => function Canvas() { return null; } }));

const widget = (id: string, type: string, title: string) => ({ id, type, layerId: type === "note" ? null : "L", title, field: type === "category" ? "kind" : null, agg: "count", aggField: null,
  unit: null, note: type === "note" ? "Counted by hand." : null, format: null, visible: true });
const view = {
  name: "Harbour", viewport: { lng: 0, lat: 40, zoom: 1.3, pitch: 0, bearing: 0 }, theme: "dark",
  basemapUrl: BASEMAPS[0].url, basemapForTheme: null, basemapKey: BASEMAPS[0].key, customBasemap: null, basemapPinned: false,
  basemapKind: "vector", basemapAttribution: BUILT_IN_ATTRIBUTION, basemapLayers: null, note: null, legendCorner: null,
  legendOrder: null, timeline: null,
  widgets: [widget("ships", "formula", "Ships"), widget("kinds", "category", "Kinds"), widget("about", "note", "About")],
  layers: [{
    id: "L", name: "ports_2024", style: defaultStyle("POINT"), visible: true, tooltip: null, popup: null, inLegend: false,
    // Its cells are computed on the server, a reader's selection among them.
    viz: { type: "hexbin" }, legendTitle: "Ports", legendLabels: null, legendAttrs: null,
    render: { layerId: "L", ok: true, mode: "inline", geometryType: "POLYGON", geojson: { type: "FeatureCollection", features: [] } }, liveFilters: [],
  }],
  viewerControls: { tilt: true, fit: true, coords: true, theme: true, basemap: true },
} as unknown as ViewData;
const SHIPS = { id: "ships", type: "formula", value: 7, baseline: 7 };
const KINDS = { id: "kinds", type: "category", categories: [{ value: "tug", n: 4 }, { value: "ferry", n: 3 }], other: null };
const failed = (id: string, errorCode: string) => ({ id, errorCode, error: "Raise DEZFIL_QUERY_MEMORY_MB, LINE 1: SELECT secret_col" });

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const drain = async () => { for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve)); };

async function open() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const host = installDomHost();
  Object.assign(host.window, { setInterval, clearInterval, setTimeout, clearTimeout, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  vi.stubGlobal("HTMLElement", HostElement);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const page = host.document.createElement("div");
  page.setAttribute("data-published-view", "");
  host.document.body.appendChild(page);
  const root = createRoot(page as unknown as Element);
  cleanups.push(() => { act(() => root.unmount()); host.uninstall(); });
  const step = (work: () => void) => act(async () => { work(); await drain(); });
  await step(() => root.render(<PublishedView addresses={linkAddresses("tok")} basemapUrl={BASEMAPS[0].url} basemaps={BASEMAPS} />));
  await step(() => w.calls[0].ok(view));
  const next = () => step(() => { vi.advanceTimersByTime(200); });
  await next();
  const asked = (what: string) => w.calls.filter((c) => c.path === `/api/published/tok/${what}`);
  const button = (within: string) => page.querySelector(within)?.querySelectorAll("button").find((el) => el.textContent === "Try again") ?? null;
  return {
    values: () => asked("widget-values"), drawings: () => asked("render/L"),
    answer: (call: WireCall, how: (call: WireCall) => void) => step(() => how(call)),
    /** Each card that failed: what it says, its title first, and whether it can be tried again. */
    cards: () => page.querySelectorAll("[data-card-failed]").map((card) => [card.textContent.replace(/Try again$/, ""), card.textContent.endsWith("Try again")]),
    note: (mark: string) => page.querySelector(mark)?.textContent ?? null,
    again: async (within: string) => { await step(() => button(within)!.click()); await next(); },
    pick: async (value: string) => { await step(() => page.querySelectorAll("button").find((el) => el.textContent.startsWith(value))!.click()); await next(); },
    text: () => page.textContent,
  };
}

describe("a chart that cannot be shown", () => {
  it.each([
    ["sql_error", "Its data may have been changed or removed.", false],
    ["widget_layer_missing", "Its data may have been changed or removed.", false],
    ["catalogue_not_published", "It needs data that this map does not share.", false],
    ["query_result_too_large", "This chart has more data than can be shown.", false],
    ["query_timeout", "It took too long. Try again in a moment.", true],
    ["storage_full", "Something went wrong on the server. Try again in a moment.", true],
  ])("%s", async (code, says, again) => {
    const page = await open();
    await page.answer(page.values()[0], (call) => call.ok({ widgets: [SHIPS, failed("kinds", code)], layers: [] }));
    expect(page.cards()).toEqual([[`Kinds${says}`, again]]);
    // The other cards stand as they are.
    expect(page.text()).toContain("7");
    expect(page.text()).toContain("Counted by hand.");
    expect(page.text()).not.toMatch(/DEZFIL|secret_col|SQL/);
  });

  it.each<[string, (call: WireCall) => void, string]>([
    ["the server has a fault", (call) => call.refuse(500, "internal", "Boom."), "Something went wrong on the server. Try again in a moment."],
    ["it took too long", (call) => call.refuse(422, "query_timeout", "120s."), "It took too long. Try again in a moment."],
  ])("says so on every card with data where %s, with one try for all", async (_, how, says) => {
    const page = await open();
    await page.answer(page.values()[0], how);
    expect(page.cards()).toEqual([[`Ships${says}`, false], [`Kinds${says}`, false]]);
    expect(page.note("[data-rail-error]")).toBe(`Widgets couldn't update: ${says}Try again`);
    expect(page.text()).toContain("Counted by hand.");
    await page.again("[data-rail-error]");
    await page.answer(page.values()[1], (call) => call.ok({ widgets: [SHIPS, KINDS], layers: [] }));
    expect([page.cards(), page.note("[data-rail-error]")]).toEqual([[], null]);
  });
});

describe("a reader's selection", () => {
  async function picked(how: (call: WireCall) => void) {
    const page = await open();
    await page.answer(page.values()[0], (call) => call.ok({ widgets: [SHIPS, KINDS], layers: [] }));
    await page.pick("tug");
    await page.answer(page.drawings()[0], how);
    return page;
  }
  const drawingFailed = (code: string) => (call: WireCall) => call.ok({ layerId: "L", ok: false, error: { code, message: "LINE 1: SELECT secret_col" } });

  it.each<[string, (call: WireCall) => void, string, boolean]>([
    ["its data is gone", drawingFailed("sql_error"), "Its data may have been changed or removed.", false],
    ["it took too long", drawingFailed("query_timeout"), "It took too long. Try again in a moment.", true],
    ["it has become too much to draw", drawingFailed("render_cap_exceeded"), "It has more data than this map can draw.", false],
    ["the server is busy", (call) => call.refuse(429, "rate_limited", "Slow down."), "The server is busy. Try again in a moment.", true],
    ["there is no connection", (call) => call.cut(), "The server can’t be reached. Check your connection, then try again.", true],
    ["the map no longer has the field", (call) => call.refuse(400, "field_not_published", "The field \"kind\" is not part."), "This selection can no longer be applied. Clear it to continue.", false],
    ["the column is another now", (call) => call.refuse(400, "selection_incompatible", "The selection on \"kind\"."), "This selection can no longer be applied. Clear it to continue.", false],
  ])("leaves the layer drawn and says why where %s", async (_, how, says, again) => {
    const page = await picked(how);
    expect(page.note("[data-settle-failed]")).toBe(`Selection not applied to “Ports”: ${says}${again ? "Try again" : ""}`);
    expect(page.note("[data-layer-failed]")).toBeNull();
  });

  it("is cleared at the card it was made on, which says so too", async () => {
    const page = await picked((call) => call.refuse(400, "selection_incompatible", "No."));
    await page.answer(page.values()[1], (call) => call.refuse(400, "selection_incompatible", "No."));
    const says = "This selection can no longer be applied. Clear it to continue.";
    expect(page.cards()).toEqual([[`Ships${says}`, false], [`Kinds${says}`, false]]);
    expect(page.note("[data-rail-error]")).toBe(`Widgets couldn't update: ${says}`);
    expect(page.note('[aria-label="Widget menu"]')).not.toBeNull();
  });
});
