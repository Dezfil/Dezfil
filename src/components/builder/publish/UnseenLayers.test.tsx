import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { SignedIn } from "../../sharing/signed-in";
import { HostElement, installDomHost } from "../../testing/dom-host";
import type { LayerRenderData } from "../render-data";
import { PublishControl } from "./PublishControl";
import { PublishPopover } from "./PublishPopover";
import { UndrawnLayers } from "./undrawn";

/**
 * Which layers of a map its readers will not see, and why, said to the person
 * who publishes it before they do. Publishing goes on. What an Editor cannot
 * open says nothing about the readers, who see what the map's owner can: the
 * Editor reads only that the layer is not available to them. The map's reads
 * are fakes; which reason a layer has is the server's.
 */
vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light" }) }));

const LENA = { name: "Lena Vogel", sqlName: "lena_vogel" }, JONAS = { name: "Jonas Weber", sqlName: "jonas_weber" };
const seen = { layerId: "l1", name: "Stations", mode: "derived", list: null, fields: [{ name: "name", required: false }], available: ["name"] };
const layer = (name: string, unseen: string) => ({ layerId: name, name, unseen,
  ...(unseen === "hidden" ? { hidden: true, fields: [] } : { error: "The layer's fields could not be resolved." }) });

let layers: unknown[], sent: string[];
let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>, container: HostElement;

beforeEach(() => {
  layers = [seen]; sent = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (init?.method && init.method !== "GET") sent.push(`${init.method} ${url}`);
    if (url === "/api/config") return Response.json({ rules: {} });
    if (url === "/api/account") return Response.json({ account: { id: "a1", isAdmin: false } });
    if (url === "/api/maps/m/dependencies") return Response.json({ datasets: [] });
    if (url === "/api/maps/m/published-fields") return Response.json({ layers });
    const kept = { theme: "light", viewerControls: { tilt: true, fit: true, tooltips: true, tooltipButton: true, basemap: true, coords: false } };
    if (url === "/api/maps/m/publish/settings") return Response.json({ ...kept, published: false, revision: "1" });
    if (url === "/api/maps/m/publish") return Response.json({ ...kept, token: "t", publishedAt: "2026-10-01T00:00:00Z" });
    return Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });
  }));
  host = installDomHost();
  Object.defineProperty(HostElement.prototype, "getBoundingClientRect", { configurable: true, value: () => ({ top: 0 }) });
  Object.assign(host.window, { location: { origin: "https://maps.example.test" } });
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); });

const settle = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const map = (published: boolean): MapWithLayers => ({ id: "m", name: "Collisions", layers: [], updatedAt: "2026-10-08T00:00:00Z", owner: LENA, home: "lena_vogel",
  publishToken: published ? "t" : null, publishedAt: published ? "2026-10-01T00:00:00Z" : null, published }) as unknown as MapWithLayers;
async function open(published: boolean) {
  await act(async () => root.render(<PublishPopover map={map(published)} onChange={() => {}} />));
  await settle();
}
const button = (name: string) => host.document.body.querySelectorAll("button").find((one) => (one.getAttribute("aria-label") ?? one.textContent).startsWith(name))!;
const press = async (name: string) => { await act(async () => button(name).click()); await settle(); };
const said = () => host.document.body.querySelectorAll("p").map((p) => p.textContent).filter((text) => /^Readers (won|don)/.test(text));
const rows = () => host.document.body.querySelectorAll("span").map((one) => one.textContent).filter((text) => /published|unavailable|not available|query fails/.test(text) && text.length < 40);

it("names the layers that readers will not see, each with its reason, before the map is published, and publishes it all the same", async () => {
  layers = [layer("Parks", "hidden"), seen, layer("District rates", "unavailable"), layer("Roads", "hidden"), layer("Old wells", "failed")];
  await open(false);
  expect(said()).toEqual([
    "Readers won’t see District rates, which is not available to you.",
    "Readers won’t see Old wells, whose query fails.",
    "Readers won’t see Parks and Roads, which are hidden.",
  ]);
  // They count neither as layers nor as fields that go out with the map.
  expect(button("Fields readers will see").textContent).toBe("Fields readers will see1 layer · 1 field");
  await press("Fields readers will see");
  expect(rows()).toEqual(["hidden, not published", "not available to you", "hidden, not published", "its query fails"]);
  expect(button("Publish map").hasAttribute("disabled")).toBe(false);
  await press("Publish map");
  expect(sent).toEqual(["POST /api/maps/m/publish"]);
});

it("says it of a map that is published in the present, and nothing where readers see every layer", async () => {
  layers = [seen, layer("District rates", "unavailable"), layer("Clinics", "unavailable")];
  await open(true);
  expect(said()).toEqual(["Readers don’t see District rates and Clinics, which are not available to you."]);
  layers = [seen, { layerId: "l2", name: "Busy", error: "The server is busy." }];
  act(() => root.unmount());
  root = createRoot(container as unknown as Element);
  await open(false);
  // It is not known what becomes of a layer that could not be asked about.
  expect(said()).toEqual([]);
});

it("tells somebody else than the owner which layers are hidden, and nothing of what readers see of a layer they cannot open", async () => {
  layers = [seen, layer("Parks", "hidden"), layer("District rates", "unavailable")];
  await act(async () => root.render(<SignedIn account={JONAS}><PublishControl map={map(false)} onChange={() => {}} /></SignedIn>));
  await settle();
  await press("Draft");
  expect(said()).toEqual(["Readers won’t see Parks, which is hidden."]);
  await press("Fields readers will see");
  expect(rows()).toEqual(["hidden, not published", "not available to you"]);
});

describe("a layer that the open page could not draw", () => {
  const failed = (code: string, message = "No."): Partial<LayerRenderData> => ({ ok: false, error: { code, message } });
  const roads = { ...seen, layerId: "roads", name: "Roads" }, wells = { ...seen, layerId: "wells", name: "Wells" };
  const show = async (published: boolean, renders: Record<string, Partial<LayerRenderData>>) => {
    await act(async () => root.render(<UndrawnLayers renders={renders as Record<string, LayerRenderData>}><PublishPopover map={map(published)} onChange={() => {}} /></UndrawnLayers>));
    await settle();
  };
  const undrawn = () => host.document.body.querySelectorAll('[data-unseen-layers="undrawn"]').map((one) => one.textContent);

  it("is named though its query can be described, before the map is published and while it is", async () => {
    layers = [seen, roads];
    await show(false, { l1: { ok: true }, roads: failed("geometry_not_supported") });
    expect(undrawn()).toEqual(["This page couldn’t draw Roads. Readers may not see it either."]);
    expect(button("Publish map").hasAttribute("disabled")).toBe(false);
    await show(true, { roads: failed("sql_error"), l1: failed("render_cap_exceeded") });
    expect(undrawn()).toEqual(["This page couldn’t draw Stations and Roads. Readers may not see them either."]);
  });

  it("is not named twice, nor where it is this person or the connection that kept it from the page", async () => {
    layers = [seen, roads, wells, layer("Old wells", "failed"), layer("Parks", "hidden")];
    await show(false, { roads: failed("network"), wells: failed("sql_error", "The dataset \"rates\" is not available to you."), l1: failed("internal"),
      "Old wells": failed("sql_error"), Parks: failed("sql_error") });
    expect(undrawn()).toEqual([]);
    expect(said()).toEqual(["Readers won’t see Old wells, whose query fails.", "Readers won’t see Parks, which is hidden."]);
  });
});
