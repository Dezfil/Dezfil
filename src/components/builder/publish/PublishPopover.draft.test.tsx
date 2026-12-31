import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublishedPauseProvider } from "@/components/published-pause";
import { savesOpen, savesRefused } from "@/components/auth/open-saves";
import { DocumentEditorContext, type DocumentEditorPort } from "@/components/document-editor-context";
import { DocumentSequence } from "@/components/document-sequence";
import { SignedIn } from "@/components/sharing/signed-in";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { HostElement, installDomHost } from "../../testing/dom-host";
import { DraftChoicesProvider } from "./draft-choices";
import { PublishControl } from "./PublishControl";

/**
 * What a draft's readers will be able to do, chosen in the Publish panel
 * before the map is public: where the choices start, that each is stored with
 * the map as it is made, and that the map is published only with what the
 * panel shows. The server is a fake that keeps what it is sent, and publishes
 * with what it has where the call states nothing.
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
const changedSince = () => Response.json({ error: { code: "settings_changed", message: "The choices changed." } }, { status: 409 });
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
let kept: { theme: "light" | "dark" | null; viewerControls: object; revision: number; published?: boolean; editRevision?: string }, reads: number, saves: object[];
let notTaken: (() => Response | Promise<Response>)[], unread: (() => Response)[];
/** What each map that was published went public with, and what happens on the
 * server just before the next publication is looked at. */
let went: object[], justBefore: (() => void)[];
let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let container: HostElement;

beforeEach(() => {
  app.theme = "light"; rule = "everyone"; answers = []; writes = []; standings = []; looks = 0; waits.length = 0; changed = vi.fn();
  kept = { theme: null, viewerControls: ON, revision: 1 }; reads = 0; saves = []; notTaken = []; unread = []; went = []; justBefore = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input), method = init?.method ?? "GET";
    if (url === "/api/maps/m/publish/settings") {
      const settings = () => Response.json({ published: false, ...kept, revision: String(kept.revision) });
      if (method === "GET") { reads += 1; return unread.shift()?.() ?? settings(); }
      const { settingsRevision, ...change } = JSON.parse(String(init!.body)) as { settingsRevision: string; viewerControls?: object };
      saves.push(change);
      const no = await notTaken.shift()?.();
      if (no) return no;
      if (settingsRevision !== String(kept.revision)) return changedSince();
      kept = { ...kept, ...change, viewerControls: { ...kept.viewerControls, ...change.viewerControls }, revision: kept.revision + 1 };
      return settings();
    }
    if (method !== "GET") {
      const { settingsRevision, ...body } = JSON.parse(String(init!.body)) as { settingsRevision?: string };
      writes.push({ method, url, body });
      const answer = answers.shift();
      if (answer) return answer();
      if (method === "POST") {
        justBefore.shift()?.();
        if (settingsRevision !== undefined && settingsRevision !== String(kept.revision)) return changedSince();
      }
      const { theme, viewerControls } = { ...kept, ...writes.at(-1)!.body as object };
      if (method === "POST") went.push({ theme: theme ?? "dark", off: Object.entries(viewerControls).filter(([, on]) => !on).map(([key]) => key) });
      return Response.json({ token: "tok", publishedAt: "2026-10-09T00:00:00Z" });
    }
    if (url === "/api/config") return Response.json({ rules: { "publishing.publish": rule, "publishing.embedding": "any" } });
    if (url === "/api/account") return Response.json({ account: { id: "a1", isAdmin: false } });
    if (url === "/api/maps/m/published-fields") return Response.json({ layers: [] });
    if (url === "/api/maps/m/publish" && ++looks && standings.length) return standings.shift()!();
    if (url === "/api/maps/m/publish") return Response.json({ token: "tok", publishedAt: "2026-10-09T00:00:00Z" });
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
    expect(saves).toEqual([{ viewerControls: { tilt: false } }, { theme: "dark" }, { theme: "light" }]);
  });

  it("are what the map is published with, by the one request, which leaves them to the server", async () => {
    await draw(); await toggle();
    await press("Dark");
    await turn("Basemap picker", false); await turn("Cursor coordinates", false); await turn("Basemap picker", true);
    await press("Publish map");
    expect([writes, went]).toEqual([[{ method: "POST", url: "/api/maps/m/publish", body: {} }], [{ theme: "dark", off: ["coords"] }]]);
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
    // Nobody chose a mode, so the app's goes along.
    expect([writes.map((write) => write.body), went]).toEqual([[{ theme: "light" }], [{ theme: "light", off: ["tooltips"] }]]);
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
    expect([writes.length, went]).toEqual([2, [{ theme: "dark", off: ["fit"] }]]);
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
    expect([writes[2].body, kept.viewerControls]).toEqual([{ theme: "light" }, { ...ON, coords: false }]);
  });

  const locked = () => [...CONTROLS.map((name) => box(name)!.disabled), ...["Light", "Dark"].map((name) => button(name)!.disabled),
    button("Publish map")!.getAttribute("aria-disabled") === "true"];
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
    expect(went).toEqual([{ theme: "dark", off: ["tilt"] }]);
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
    // The published map has its own, as the server keeps them.
    kept = { theme: "dark", viewerControls: { ...ON, fit: false }, revision: 6, published: true };
    await draw(draft(LIVE));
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
    expect(saves).toEqual([{ theme: "dark" }, { viewerControls: { tilt: false, fit: false } }]);
    expect(went).toEqual([{ theme: "dark", off: ["tilt", "fit"] }]);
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
    // Publishing asks once more for a save that did not go.
    notTaken = [cut];
    await turn("3D tilt", false); await settle();
    await press("Publish map");
    expect(went).toEqual([{ theme: "dark", off: ["tilt"] }]);
  });

  it("give way to those another window saved, and say so", async () => {
    await draw(); await toggle();
    kept = { theme: "dark", viewerControls: { ...ON, coords: false }, revision: 5 };
    await turn("3D tilt", false); await settle();
    expect(shown()).toEqual({ mode: "Dark", off: ["Cursor coordinates"] });
    expect(panel()!.querySelector('[role="alert"]')!.textContent).toContain("The choices for readers were changed elsewhere. They are shown here as they are now.");
    await turn("3D tilt", false); await settle();
    expect([kept.viewerControls, panel()!.querySelector('[role="alert"]')]).toEqual([{ ...ON, coords: false, tilt: false }, null]);
  });

  const alerts = () => panel()!.querySelectorAll('[role="alert"]').map((note) => note.textContent);
  const ELSEWHERE = "The choices for readers were changed elsewhere. They are shown here as they are now.";
  const NEWER = `The map is not published. ${ELSEWHERE}`;

  it.each([
    ["another window", async () => { kept = { theme: "dark", viewerControls: { ...ON, coords: false }, revision: 5 }; }],
    ["the assistant, after a pick here", async () => {
      await turn("3D tilt", false); await settle();
      kept = { ...kept, theme: "dark", viewerControls: { ...ON, coords: false }, revision: 5 };
    }],
  ])("are shown and not published where %s saved others while the panel was open", async (_, meanwhile) => {
    await draw(); await toggle();
    await meanwhile();
    await press("Publish map");
    expect([went, shown(), alerts()]).toEqual([[], { mode: "Dark", off: ["Cursor coordinates"] }, [expect.stringContaining(NEWER)]]);
    await press("Publish map");
    expect([went, alerts()]).toEqual([[{ theme: "dark", off: ["coords"] }], []]);
  });

  it.each([
    ["a control", () => { kept = { ...kept, viewerControls: { ...ON, coords: false }, revision: 5 }; }, { mode: "Light", off: ["Cursor coordinates"] }],
    ["the mode, where the app's would have gone along", () => { kept = { ...kept, theme: "dark", revision: 5 }; }, { mode: "Dark", off: [] }],
  ])("are shown and not published where somebody saved %s in the last moment", async (_, saves, then) => {
    await draw(); await toggle();
    justBefore = [saves];
    await press("Publish map");
    expect([went, shown(), alerts()]).toEqual([[], then, [expect.stringContaining(NEWER)]]);
    // Read, they go out by the next press.
    await press("Publish map");
    expect([went.length, alerts()]).toEqual([1, []]);
  });

  it("are read each time the panel opens, and a pick then changes that one alone", async () => {
    await draw(); await toggle();
    await turn("Fit to data", false); await settle();
    await toggle();
    kept = { theme: "dark", viewerControls: { ...ON, coords: false }, revision: 5 };
    await toggle();
    expect([shown(), alerts()]).toEqual([{ mode: "Dark", off: ["Cursor coordinates"] }, []]);
    await turn("3D tilt", false); await settle();
    expect([saves.at(-1), kept.viewerControls]).toEqual([{ viewerControls: { tilt: false } }, { ...ON, tilt: false, coords: false }]);
  });

  it.each([
    ["was overtaken", () => { kept = { theme: "dark", viewerControls: { ...ON, coords: false }, revision: 5 }; }, NEWER],
    ["is refused", () => { notTaken = [1, 2].map(() => () => Response.json({ error: { code: "storage_full", message: "The disk is full." } }, { status: 507 })); }, "The map is not published. Your choices for readers are not saved. The disk is full."],
    ["is not answered", () => { notTaken = [cut, cut]; }, "The map is not published. Couldn't save your choices for readers. Is the server reachable?"],
  ])("keep the map from being published where the last pick %s, and the panel says why", async (_, happens, words) => {
    await draw(); await toggle();
    happens();
    await turn("3D tilt", false);
    await press("Publish map");
    expect([writes, alerts()[0]]).toEqual([[], expect.stringContaining(words)]);
    expect(button("Publish map")!.disabled).toBe(false);
    // Once the server is there again the next try goes, with what is shown.
    notTaken = []; unread = [];
    await press("Publish map");
    expect(went).toEqual([{ theme: kept.theme ?? "light", off: Object.entries(kept.viewerControls).filter(([, on]) => !on).map(([key]) => key) }]);
  });

  it("are shown before they are published with, also where they could not be read when a pick gave way to them", async () => {
    await draw(); await toggle();
    kept = { theme: "dark", viewerControls: { ...ON, coords: false }, revision: 5 }; unread = [cut, cut];
    await turn("3D tilt", false);
    await press("Publish map");
    expect([writes, alerts()[0]]).toEqual([[], expect.stringContaining("The map is not published. Couldn't read your choices for readers. Is the server reachable?")]);
    await press("Publish map");
    expect([writes, shown(), alerts()]).toEqual([[], { mode: "Dark", off: ["Cursor coordinates"] }, [expect.stringContaining(NEWER)]]);
    await press("Publish map");
    expect(went).toEqual([{ theme: "dark", off: ["coords"] }]);
  });

  it("are not touched where the map was published elsewhere meanwhile: the answer is its link", async () => {
    await draw(); await toggle();
    kept = { theme: "dark", viewerControls: { ...ON, coords: false }, revision: 5, published: true };
    await press("Publish map");
    expect([went, alerts(), changed.mock.calls.length]).toEqual([[], [], 1]);
  });

  it("nor where a pick told so before: nothing is sent, and nobody says that the map is not published", async () => {
    await draw(); await toggle();
    kept = { theme: "dark", viewerControls: { ...ON, coords: false }, revision: 5, published: true };
    await turn("3D tilt", false); await settle();
    expect(alerts()).toEqual([expect.stringContaining(ELSEWHERE)]);
    await press("Publish map");
    expect([writes, alerts(), changed.mock.calls.length]).toEqual([[], [], 1]);
  });

  it("are published with where it is a draft again by then, once they are shown", async () => {
    await draw(); await toggle();
    kept = { theme: "dark", viewerControls: { ...ON, coords: false }, revision: 5, published: true };
    await turn("3D tilt", false); await settle();
    kept = { theme: "light", viewerControls: ON, revision: 6 };
    await press("Publish map");
    expect([writes, shown(), alerts()]).toEqual([[], { mode: "Light", off: [] }, [expect.stringContaining(NEWER)]]);
    await press("Publish map");
    expect(went).toEqual([{ theme: "light", off: [] }]);
  });

  it("that a map published elsewhere did not take are said without a word against its publication", async () => {
    await draw(); await toggle();
    kept = { theme: "dark", viewerControls: ON, revision: 5, published: true };
    await turn("3D tilt", false); await settle();
    notTaken = [cut, cut];
    await turn("Fit to data", false); await settle();
    await press("Publish map");
    expect([writes, alerts()[0]]).toEqual([[], expect.stringMatching(/^Couldn't save your choices for readers\. Is the server reachable\?/)]);
  });

  it("leave the focus on the button while the map is published, and for the next try where that is refused", async () => {
    const land = await held();
    button("Publish map")!.focus();
    expect(button("Publish map")!.disabled).toBe(false);
    // It has the presses, and does nothing with them.
    await press("Publish map");
    expect(writes).toHaveLength(1);
    await land(Response.json({ error: { code: "conflict", message: "Somebody was faster." } }, { status: 409 }));
    expect(host.document.activeElement).toBe(button("Publish map"));
    await press("Publish map");
    expect(writes).toHaveLength(2);
  });

  it("count as a save that leaving the page waits for, the second pick behind the first too, and one that was refused stays", async () => {
    let land: () => void = () => {};
    notTaken = [() => new Promise((resolve) => { land = () => resolve(undefined as unknown as Response); }), cut];
    await draw(); await toggle();
    expect([savesOpen(), savesRefused()]).toEqual([false, false]);
    await press("Dark"); await turn("3D tilt", false); await settle();
    expect([saves.length, savesOpen()]).toEqual([1, true]);
    await toggle();
    land(); await settle();
    expect([saves.length, savesOpen(), savesRefused()]).toEqual([2, false, true]);
    await toggle(); await press("Try again");
    expect([savesOpen(), savesRefused(), kept.viewerControls]).toEqual([false, false, { ...ON, tilt: false }]);
  });

  it("are not shown while they are not known, and the map is published once they are", async () => {
    unread = [cut, cut];
    await draw(); await toggle();
    expect(panel()!.textContent).toContain("Couldn't read your choices for readers. Is the server reachable?");
    expect(panel()!.textContent).not.toContain("Opens in");
    unread = [cut];
    await press("Publish map");
    expect([writes, alerts()[0]]).toEqual([[], expect.stringContaining("The map is not published. Couldn't read your choices for readers. Is the server reachable?")]);
    await press("Try again");
    expect([shown(), alerts()]).toEqual([{ mode: "Light", off: [] }, []]);
    await press("Publish map");
    expect(went).toEqual([{ theme: "light", off: [] }]);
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
    expect(went).toEqual([{ theme: "dark", off: ["tilt"] }]);
  });

  it("are not offered on somebody else's draft", async () => {
    await draw(draft(), { me: JONAS }); await toggle();
    expect(panel()!.textContent).toContain("Only Lena can publish this map");
    expect(panel()!.textContent).not.toContain("Opens in");
    expect(panel()!.textContent).not.toContain(ALWAYS);
    expect(reads).toBe(0);
  });
});

describe("a published map's choices in the Publish panel", () => {
  /** The editor around it, with the version of the map it stands on. */
  const live = async (editor: { sequence: DocumentSequence; request: typeof fetch } | null = null, map = draft(LIVE)) => {
    await act(async () => root.render(
      <SignedIn account={LENA}>
        <PublishedPauseProvider initial={null}>
          <DocumentEditorContext.Provider value={editor as DocumentEditorPort | null}>
            <DraftChoicesProvider map={map}><PublishControl map={map} onChange={changed} /></DraftChoicesProvider>
          </DocumentEditorContext.Provider>
        </PublishedPauseProvider>
      </SignedIn>));
    await settle();
    if (!panel()) await toggle();
  };
  const editor = () => {
    const sequence = new DocumentSequence("m");
    sequence.accept({ editRevision: "e1" });
    const request: typeof fetch = (input, init) => sequence.enqueue(async () => {
      const response = await sequence.writeFetch(input, init);
      if (response.ok) sequence.accept(await response.clone().json());
      return response;
    });
    return { sequence, request };
  };
  const alerts = () => panel()!.querySelectorAll('[role="alert"]').map((note) => note.textContent);
  const ELSEWHERE = "The choices for readers were changed elsewhere. They are shown here as they are now.";
  beforeEach(() => { kept = { theme: "dark", viewerControls: { ...ON, fit: false }, revision: 1, published: true, editRevision: "e1" }; });

  it("are saved by the one that was changed, and never as the list the panel read", async () => {
    await live();
    expect(shown()).toEqual({ mode: "Dark", off: ["Fit to data"] });
    await turn("3D tilt", false); await settle(); await press("Light");
    expect([saves, writes, shown()]).toEqual([[{ viewerControls: { tilt: false } }, { theme: "light" }], [], { mode: "Light", off: ["3D tilt", "Fit to data"] }]);
  });

  it("are read again when the editor takes a newer version of the map, and a pick leaves what came with it", async () => {
    const port = editor();
    await live(port);
    // A turn of the assistant: it switches one off, and the page takes the map as it is then.
    kept = { ...kept, viewerControls: { ...ON, fit: false, coords: false }, revision: 2, editRevision: "e2" };
    await act(async () => port.sequence.accept({ editRevision: "e2" })); await settle();
    expect(shown().off).toEqual(["Fit to data", "Cursor coordinates"]);
    await turn("3D tilt", false); await settle();
    expect([kept.viewerControls, alerts()]).toEqual([{ ...ON, tilt: false, fit: false, coords: false }, []]);
    expect(port.sequence.stale).toBe(false);
  });

  it("give way to those saved elsewhere, which the panel shows and says, and the map is not halted", async () => {
    const port = editor();
    await live(port);
    kept = { ...kept, viewerControls: { ...ON, coords: false }, revision: 7 };
    await turn("3D tilt", false); await settle();
    expect([shown().off, alerts(), port.sequence.stale]).toEqual([["Cursor coordinates"], [expect.stringContaining(ELSEWHERE)], false]);
    await turn("3D tilt", false); await settle();
    expect([kept.viewerControls, alerts()]).toEqual([{ ...ON, tilt: false, coords: false }, []]);
  });

  it("say that they gave way also where the map itself was changed elsewhere, until the person picks again or closes the panel", async () => {
    await live(editor());
    const elsewhere = () => { kept = { ...kept, viewerControls: { ...ON, coords: false }, revision: kept.revision + 1, editRevision: `other ${kept.revision}` }; };
    elsewhere();
    const before = reads;
    await turn("3D tilt", false); await settle();
    // The map is another by now, too, so its choices are read once more.
    expect([reads - before, shown().off, alerts()]).toEqual([2, ["Cursor coordinates"], [expect.stringContaining(ELSEWHERE)]]);
    await turn("3D tilt", false); await settle();
    expect(alerts()).toEqual([]);
    elsewhere();
    await turn("Fit to data", false); await settle();
    expect(alerts()).toEqual([expect.stringContaining(ELSEWHERE)]);
    await toggle(); await toggle();
    expect(alerts()).toEqual([]);
  });

  it("say that they gave way also on a map that waits for a reload since, where none can be picked, until the panel closes", async () => {
    const port = editor();
    await live(port);
    kept = { ...kept, viewerControls: { ...ON, coords: false }, revision: 7 };
    await turn("3D tilt", false); await settle();
    const sent = saves.length;
    await act(async () => port.sequence.halt()); await settle();
    expect([shown().off, alerts(), button("Try again")]).toEqual([["Cursor coordinates"], [expect.stringContaining(ELSEWHERE)], undefined]);
    expect(CONTROLS.map((name) => box(name)!.disabled)).toEqual(Array(CONTROLS.length).fill(true));
    await toggle(); await toggle();
    expect([shown().off, alerts(), saves.length]).toEqual([["Cursor coordinates"], [], sent]);
  });

  it("stay as picked where the save is refused, say why, can be sent again, and hold a step out of the page", async () => {
    notTaken = [() => Response.json({ error: { code: "forbidden", message: "Only its owner can." } }, { status: 403 })];
    const port = editor();
    await live(port);
    await turn("3D tilt", false); await settle();
    expect([shown().off, alerts(), savesRefused(), port.sequence.stale]).toEqual([["3D tilt", "Fit to data"],
      [expect.stringContaining("Your choices for readers are not saved. Only its owner can.")], true, false]);
    await press("Try again");
    expect([kept.viewerControls, alerts(), savesRefused()]).toEqual([{ ...ON, tilt: false, fit: false }, [], false]);
  });

  it("wait for the map's edits that are on their way, and count as a save until they are stored", async () => {
    const port = editor();
    await live(port);
    let land: () => void = () => {};
    void port.sequence.enqueue(() => new Promise<void>((resolve) => { land = resolve; }));
    await turn("3D tilt", false); await settle();
    expect([saves, savesOpen()]).toEqual([[], true]);
    land(); await settle();
    expect([saves.length, savesOpen()]).toEqual([1, false]);
  });
});
