import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublishedPauseProvider } from "@/components/published-pause";
import { SignedIn } from "@/components/sharing/signed-in";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { HostElement, installDomHost } from "../../testing/dom-host";
import { DraftChoicesProvider } from "./draft-choices";
import { PublishControl } from "./PublishControl";

/**
 * What a draft's readers will be able to do, chosen in the Publish panel
 * before the map is public: where the choices start, that each is stored with
 * the map as it is made, and that publishing takes them along in its one
 * request. The server is a fake that keeps what it is sent.
 */
const waits = vi.hoisted(() => [] as (() => void)[]);
vi.mock("../../server-wait", async (original) => ({
  ...(await original<typeof import("../../server-wait")>()),
  pause: (_ms: number, signal?: AbortSignal) => new Promise<void>((resolve) => { waits.push(resolve); signal?.addEventListener("abort", () => resolve()); }),
}));
const app = vi.hoisted(() => ({ theme: "light" as "light" | "dark" }));
vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: app.theme }) }));

const LENA = { name: "Lena Vogel", sqlName: "lena_vogel" }, JONAS = { name: "Jonas Weber", sqlName: "jonas_weber" };
const CONTROLS = ["3D tilt", "Fit to data", "Tooltip button", "Basemap picker", "Cursor coordinates"];
const ON = { tilt: true, fit: true, tooltips: true, tooltipButton: true, basemap: true, coords: true };
const ALWAYS = "Zoom and north are always on.", NEXT_LOAD = "Changes reach the live link on the next load.";
const NO_ONE = "No one can publish maps on this instance.";
const NOT_PUBLISHED = "Couldn't publish the map. Is the server reachable?";
const NOT_KNOWN = "The connection was lost. It is not known whether the map is published. This panel asks again until the server answers.";
const cut = (): never => { throw new TypeError("Failed to fetch"); };

const draft = (over: Partial<MapWithLayers> = {}): MapWithLayers =>
  ({ id: "m", name: "Harbour", layers: [], updatedAt: "2026-10-08T00:00:00Z", owner: LENA, publishToken: null, publishedAt: null, published: false, ...over }) as unknown as MapWithLayers;
const LIVE = { publishToken: "tok", publishedAt: "2026-10-09T00:00:00Z", published: true };

let rule: string;
let answers: (() => Response | Promise<Response>)[];
let changed: ReturnType<typeof vi.fn<() => void>>;
/** What the server says when it is asked about the publication, in turn. */
let standings: (() => Response)[], looks: number;
let writes: { method: string; url: string; body: unknown }[];
/** The choices the server has of the draft, how often they were asked for,
 * and each save of them, with what it answers where it is not taken. */
let kept: { theme: "light" | "dark" | null; viewerControls: object; revision: number }, reads: number, saves: object[];
let notTaken: (() => Response | Promise<Response>)[], unread: (() => Response)[];
let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let container: HostElement;

beforeEach(() => {
  app.theme = "light"; rule = "everyone"; answers = []; writes = []; standings = []; looks = 0; waits.length = 0; changed = vi.fn();
  kept = { theme: null, viewerControls: ON, revision: 1 }; reads = 0; saves = []; notTaken = []; unread = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input), method = init?.method ?? "GET";
    if (url === "/api/maps/m/publish/settings") {
      const settings = () => Response.json({ published: false, ...kept, revision: String(kept.revision) });
      if (method === "GET") { reads += 1; return unread.shift()?.() ?? settings(); }
      const { expectedRevision, ...change } = JSON.parse(String(init!.body)) as { expectedRevision: string };
      saves.push(change);
      const no = await notTaken.shift()?.();
      if (no) return no;
      if (expectedRevision !== String(kept.revision)) return Response.json({ error: { code: "stale_revision", message: "This item has changed." } }, { status: 409 });
      kept = { ...kept, ...change, revision: kept.revision + 1 };
      return settings();
    }
    if (method !== "GET") {
      writes.push({ method, url, body: JSON.parse(String(init!.body)) });
      return answers.shift()?.() ?? Response.json({ token: "tok", publishedAt: "2026-10-09T00:00:00Z" });
    }
    if (url === "/api/config") return Response.json({ rules: { "publishing.publish": rule, "publishing.embedding": "any" } });
    if (url === "/api/account") return Response.json({ account: { id: "a1", isAdmin: false } });
    if (url === "/api/maps/m/published-fields") return Response.json({ layers: [] });
    if (url === "/api/maps/m/publish" && ++looks && standings.length) return standings.shift()!();
    if (url === "/api/maps/m/publish") return Response.json({ token: "tok", publishedAt: "2026-10-09T00:00:00Z", theme: "dark", viewerControls: { ...ON, fit: false } });
    return Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });
  }));
  host = installDomHost();
  Object.assign(host.window, { location: { origin: "https://maps.example.test" }, innerHeight: 900 });
  Object.assign(HostElement.prototype, { getBoundingClientRect: () => ({ top: 0 }) });
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  Reflect.deleteProperty(HostElement.prototype, "getBoundingClientRect");
  vi.unstubAllGlobals();
});

const settle = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const button = (text: string) => container.querySelectorAll("button").find((b) => b.textContent === text);
const press = async (text: string) => { await act(async () => button(text)!.click()); await settle(); };
const box = (text: string) => container.querySelectorAll("label").find((l) => l.textContent === text)?.querySelector("input");
const props = (element: HostElement) =>
  (element as unknown as Record<string, Record<string, (event: unknown) => void>>)[Object.keys(element).find((name) => name.startsWith("__reactProps$"))!];
const turn = (text: string, checked: boolean) => act(async () => props(box(text)!).onChange({ currentTarget: { checked } }));

/** The builder around the button, on a computer or in a phone's form, which
 * draws a button of its own. */
const draw = async (map = draft(), { me = LENA, form = "computer", paused = false } = {}) => {
  await act(async () => root.render(
    <SignedIn account={me}>
      <PublishedPauseProvider initial={paused ? { by: null, sentence: "Visitors see that it is paused.", link: null } as never : null}>
        <DraftChoicesProvider map={map}><PublishControl key={form} map={map} onChange={changed} /></DraftChoicesProvider>
      </PublishedPauseProvider>
    </SignedIn>));
  await settle();
};
const panel = () => container.querySelector('[id="publish-popover"]');
const toggle = async () => { await act(async () => container.querySelector('[aria-controls="publish-popover"]')!.click()); await settle(); };
const shown = () => ({
  mode: ["Light", "Dark"].filter((mode) => button(mode)?.getAttribute("aria-pressed") === "true").join(),
  off: CONTROLS.filter((name) => !box(name)!.checked),
});

describe("a draft's choices in the Publish panel", () => {
  it("start as a first publish does, under the button", async () => {
    app.theme = "dark";
    await draw(); await toggle();
    expect(shown()).toEqual({ mode: "Dark", off: [] });
    expect(panel()!.textContent.indexOf("Publish map")).toBeLessThan(panel()!.textContent.indexOf("Opens in"));
    expect(panel()!.textContent).toContain(ALWAYS);
    // There is no live link yet that a change could reach.
    expect(panel()!.textContent).not.toContain(NEXT_LOAD);
    for (const name of ["Zoom", "North"]) expect([box(name)!.checked, box(name)!.disabled], name).toEqual([true, true]);
    for (const name of CONTROLS) expect(box(name)!.disabled, name).toBe(false);
  });

  it("follow the app's mode until one is picked, and not after", async () => {
    await draw(); await toggle();
    await turn("3D tilt", false);
    app.theme = "dark"; await draw();
    expect(shown()).toEqual({ mode: "Dark", off: ["3D tilt"] });
    // Picking the mode that is on already is a pick as well.
    await press("Dark");
    app.theme = "light"; await draw();
    expect(shown()).toEqual({ mode: "Dark", off: ["3D tilt"] });
    await press("Light");
    expect(shown().mode).toBe("Light");
    expect(writes).toEqual([]);
    expect(saves).toEqual([{ viewerControls: { ...ON, tilt: false } }, { theme: "dark" }, { theme: "light" }]);
  });

  it("go out in the one request that publishes the map", async () => {
    await draw(); await toggle();
    await press("Dark");
    await turn("Basemap picker", false); await turn("Cursor coordinates", false); await turn("Basemap picker", true);
    await press("Publish map");
    expect(writes).toEqual([{ method: "POST", url: "/api/maps/m/publish", body: { theme: "dark", viewerControls: { ...ON, coords: false } } }]);
  });

  it("say how the tooltips start, apart from whether readers have their button", async () => {
    const start = () => ["On", "Off"].filter((word) => button(word)!.getAttribute("aria-pressed") === "true").join();
    await draw(); await toggle();
    expect(start()).toBe("On");
    await press("Off");
    expect([start(), shown()]).toEqual(["Off", { mode: "Light", off: [] }]);
    await turn("Tooltip button", false);
    expect([start(), shown()]).toEqual(["Off", { mode: "Light", off: ["Tooltip button"] }]);
    await turn("Tooltip button", true);
    await press("Publish map");
    expect(writes.map((write) => write.body)).toEqual([{ theme: "light", viewerControls: { ...ON, tooltips: false } }]);
  });

  it("stay through a closed panel, a phone's form and a refusal, and go out with the second try", async () => {
    answers = [() => Response.json({ error: { code: "conflict", message: "Somebody was faster." } }, { status: 409 })];
    await draw(); await toggle();
    await press("Dark"); await turn("Fit to data", false);
    await toggle();
    expect(panel()).toBeNull();
    await toggle();
    expect(shown()).toEqual({ mode: "Dark", off: ["Fit to data"] });
    await draw(draft(), { form: "phone" }); await toggle();
    expect(shown()).toEqual({ mode: "Dark", off: ["Fit to data"] });
    await press("Publish map");
    expect(panel()!.textContent).toContain("Somebody was faster.");
    expect(shown()).toEqual({ mode: "Dark", off: ["Fit to data"] });
    await press("Publish map");
    expect(writes.map((write) => write.body)).toEqual([1, 2].map(() => ({ theme: "dark", viewerControls: { ...ON, fit: false } })));
  });

  it("stay when the map is named first, whether the name or the publishing is refused", async () => {
    const no = () => Response.json({ error: { code: "invalid_request", message: "No." } }, { status: 400 });
    answers = [no, () => Response.json({ id: "m", editRevision: "r2" }), no];
    await draw(draft({ name: "Untitled map" })); await toggle();
    await turn("Cursor coordinates", false);
    await act(async () => props(panel()!.querySelector("input[aria-describedby]")!).onChange({ target: { value: "Harbour" } }));
    await press("Publish map");
    expect([writes.map((write) => write.method), shown().off]).toEqual([["PATCH"], ["Cursor coordinates"]]);
    await press("Publish map");
    await draw();
    expect([writes.map((write) => write.method), shown().off]).toEqual([["PATCH", "PATCH", "POST"], ["Cursor coordinates"]]);
    expect(writes[2].body).toEqual({ theme: "light", viewerControls: { ...ON, coords: false } });
  });

  const locked = () => [...CONTROLS.map((name) => box(name)!.disabled), ...["Light", "Dark", "Publish map"].map((name) => button(name)!.disabled)];
  const all = (value: boolean) => Array(CONTROLS.length + 3).fill(value);
  /** Publishes, and leaves the request on its way. */
  const held = async () => {
    let land: (answer: Response) => void = () => {};
    answers = [() => new Promise((resolve) => { land = resolve; })];
    await draw(); await toggle();
    await press("Publish map");
    return async (answer: Response) => { await act(async () => land(answer)); await settle(); };
  };

  it.each([
    ["the panel is closed and opened again", async () => { await toggle(); await toggle(); }],
    ["the window takes a phone's form", async () => { await draw(draft(), { form: "phone" }); await toggle(); }],
  ])("wait while the map is being published, also when %s, since the request has them already", async (_, anew) => {
    const land = await held();
    expect(locked()).toEqual(all(true));
    await anew();
    expect(locked()).toEqual(all(true));
    await land(Response.json({ error: { code: "conflict", message: "Somebody was faster." } }, { status: 409 }));
    // The panel that is there by now says why, and lets go.
    expect(panel()!.textContent).toContain("Somebody was faster.");
    expect(locked()).toEqual(all(false));
    expect([writes.length, changed.mock.calls.length]).toEqual([1, 0]);
  });

  it("wait in a panel that is closed when the map gets published, which reads the map again", async () => {
    const land = await held();
    await toggle();
    await land(Response.json({ token: "tok", publishedAt: "2026-10-09T00:00:00Z" }));
    expect(changed).toHaveBeenCalledOnce();
  });

  it.each([
    ["breaks", cut],
    ["is given up by something in front of the server", () => new Response("<html>", { status: 502 })],
  ])("stay when the connection %s and the server says that the map is a draft", async (_, end) => {
    answers = [end]; standings = [() => new Response(null, { status: 204 })];
    await draw(); await toggle();
    await press("Dark"); await turn("3D tilt", false);
    await press("Publish map");
    expect(panel()!.textContent).toContain(NOT_PUBLISHED);
    expect([shown(), locked()]).toEqual([{ mode: "Dark", off: ["3D tilt"] }, all(false)]);
    // The next try is sent on what the server has by now.
    expect([looks, changed.mock.calls.length]).toEqual([1, 1]);
    await press("Publish map");
    expect(writes[1].body).toEqual({ theme: "dark", viewerControls: { ...ON, tilt: false } });
    expect(panel()!.textContent).not.toContain(NOT_PUBLISHED);
  });

  it("have done their work when only the answer was lost: the map is read again, and nothing says it failed", async () => {
    answers = [cut];
    await draw(); await toggle();
    await press("Publish map");
    expect([looks, changed.mock.calls.length, panel()!.querySelector('[role="alert"]')]).toEqual([1, 1, null]);
  });

  it("wait while nobody knows whether the map is published, and the panel says so until the server answers", async () => {
    answers = [cut]; standings = [cut, () => new Response(null, { status: 503 }), () => Response.json({ error: { code: "internal", message: "Oops." } }, { status: 500 })];
    await draw(); await toggle();
    await press("Publish map");
    for (const asked of [1, 2, 3]) {
      expect([looks, panel()!.querySelector('[role="alert"]')!.textContent, locked()]).toEqual([asked, NOT_KNOWN, all(true)]);
      await toggle(); await toggle();
      expect(changed).not.toHaveBeenCalled();
      waits.shift()!(); await settle();
    }
    // It was.
    expect([looks, changed.mock.calls.length, panel()!.querySelector('[role="alert"]')]).toEqual([4, 1, null]);
    expect(writes).toHaveLength(1);
  });

  it("are not asked after once the map's page is left", async () => {
    answers = [cut]; standings = [cut, cut];
    await draw(); await toggle();
    await press("Publish map");
    act(() => root.unmount());
    root = createRoot(container as unknown as Element);
    waits.splice(0).forEach((over) => over());
    await settle();
    expect([looks, changed.mock.calls.length]).toEqual([1, 0]);
  });

  it("stay when the connection breaks over the name, and nothing was asked to be published", async () => {
    answers = [cut];
    await draw(draft({ name: "Untitled map" })); await toggle();
    await turn("Cursor coordinates", false);
    await act(async () => props(panel()!.querySelector("input[aria-describedby]")!).onChange({ target: { value: "Harbour" } }));
    await press("Publish map");
    expect(panel()!.textContent).toContain(NOT_PUBLISHED);
    expect([writes.map((write) => write.method), looks, shown().off]).toEqual([["PATCH"], 0, ["Cursor coordinates"]]);
    // The name may be stored all the same.
    expect(changed).toHaveBeenCalledOnce();
  });

  it("have done their work once the map is published, and are there again after Unpublish", async () => {
    await draw(); await toggle();
    await press("Dark"); await turn("3D tilt", false); await settle();
    await draw(draft(LIVE));
    // The published map has its own, as the server keeps them.
    expect(shown()).toEqual({ mode: "Dark", off: ["Fit to data"] });
    expect(panel()!.textContent).toContain(`${ALWAYS}${NEXT_LOAD}`);
    // What was changed while it was published is what the map has then.
    kept = { theme: "dark", viewerControls: { ...ON, fit: false }, revision: 7 };
    await draw();
    expect(shown()).toEqual({ mode: "Dark", off: ["Fit to data"] });
    await turn("Fit to data", true); await settle();
    expect([kept.viewerControls, panel()!.querySelector('[role="alert"]')]).toEqual([ON, null]);
  });

  it("are there again on another visit to the map's page", async () => {
    await draw(); await toggle();
    await press("Dark"); await turn("3D tilt", false); await settle();
    act(() => root.unmount());
    root = createRoot(container as unknown as Element);
    app.theme = "light";
    await draw(); await toggle();
    expect(shown()).toEqual({ mode: "Dark", off: ["3D tilt"] });
  });

  it("are saved one after the other, and publishing waits for the one on its way", async () => {
    let land: () => void = () => {};
    notTaken = [() => new Promise((resolve) => { land = () => resolve(undefined as unknown as Response); })];
    await draw(); await toggle();
    await press("Dark"); await turn("3D tilt", false); await turn("Fit to data", false); await settle();
    expect(saves).toEqual([{ theme: "dark" }]);
    await press("Publish map");
    expect(writes).toEqual([]);
    land(); await settle();
    // What was picked meanwhile goes in one.
    expect(saves).toEqual([{ theme: "dark" }, { viewerControls: { ...ON, tilt: false, fit: false } }]);
    expect(writes.map((write) => write.body)).toEqual([{ theme: "dark", viewerControls: { ...ON, tilt: false, fit: false } }]);
  });

  it("stay chosen when they are not saved, and the panel says so, tries again, and publishes with them", async () => {
    const words = () => panel()!.querySelector('[role="alert"]')?.textContent;
    notTaken = [cut, () => Response.json({ error: { code: "storage_full", message: "The disk is full." } }, { status: 507 })];
    await draw(); await toggle();
    await press("Dark");
    expect([words(), shown().mode, kept.theme]).toEqual([expect.stringContaining("Couldn't save your choices for readers. Is the server reachable?"), "Dark", null]);
    await press("Try again");
    expect([words(), shown().mode, kept.theme]).toEqual([expect.stringContaining("Your choices for readers are not saved. The disk is full."), "Dark", null]);
    await toggle(); await toggle();
    expect(words()).toContain("The disk is full.");
    await press("Try again");
    expect([words(), shown().mode, kept.theme]).toEqual([undefined, "Dark", "dark"]);
    notTaken = [cut];
    await turn("3D tilt", false); await settle();
    await press("Publish map");
    expect(writes.map((write) => write.body)).toEqual([{ theme: "dark", viewerControls: { ...ON, tilt: false } }]);
  });

  it("give way to those another window saved, and say so", async () => {
    await draw(); await toggle();
    kept = { theme: "dark", viewerControls: { ...ON, coords: false }, revision: 5 };
    await turn("3D tilt", false); await settle();
    expect(shown()).toEqual({ mode: "Dark", off: ["Cursor coordinates"] });
    expect(panel()!.querySelector('[role="alert"]')!.textContent).toContain("The choices for readers were changed in another window. They are shown here as they are now.");
    await turn("3D tilt", false); await settle();
    expect([kept.viewerControls, panel()!.querySelector('[role="alert"]')]).toEqual([{ ...ON, coords: false, tilt: false }, null]);
  });

  it("are not shown while they are not known, and publishing states none of them", async () => {
    unread = [cut, cut];
    await draw(); await toggle();
    expect(panel()!.textContent).toContain("Couldn't read your choices for readers. Is the server reachable?");
    expect(panel()!.textContent).not.toContain("Opens in");
    await press("Publish map");
    expect(writes.map((write) => write.body)).toEqual([{}]);
    await press("Try again");
    expect(shown()).toEqual({ mode: "Light", off: [] });
  });

  it("are shown and off where this instance does not let the person publish, and say why", async () => {
    rule = "none";
    await draw(); await toggle();
    expect(shown()).toEqual({ mode: "Light", off: [] });
    for (const name of CONTROLS) expect(box(name)!.disabled, name).toBe(true);
    for (const mode of ["Light", "Dark"]) expect(button(mode)!.disabled, mode).toBe(true);
    expect(container.querySelector(`[title="${NO_ONE}"]`)!.textContent).toContain("Opens in");
  });

  it("work while published maps are paused", async () => {
    await draw(draft(), { paused: true }); await toggle();
    await press("Dark"); await turn("3D tilt", false);
    await press("Publish map");
    expect(writes[0].body).toEqual({ theme: "dark", viewerControls: { ...ON, tilt: false } });
  });

  it("are not offered on somebody else's draft", async () => {
    await draw(draft(), { me: JONAS }); await toggle();
    expect(panel()!.textContent).toContain("Only Lena can publish this map");
    expect(panel()!.textContent).not.toContain("Opens in");
    expect(panel()!.textContent).not.toContain(ALWAYS);
    expect(reads).toBe(0);
  });
});
